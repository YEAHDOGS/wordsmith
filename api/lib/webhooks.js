// Outgoing webhooks: when a person writes a note themselves (creates one, answers a question, edits one), every
// address they saved in Settings gets one small signed POST, so an agent can start at once instead of polling.
// Only the person's own writes are sent, never an agent's or GitHub's, and never the note's text: the receiver
// reads the note with its own token.
import { decryptText, encryptText, hmacSha256, randomToken } from './crypto.js';
import { HttpError } from './http.js';
import { rateLimit } from './rate-limit.js';
import { APP_HOST, MAX_WEBHOOK_URL, SHORT_HOSTS, WEBHOOK_OK_BELOW as OK_BELOW, WEBHOOK_OK_FROM as OK_FROM } from '../../src/lib/models.js';

/** The timeline events worth waking an agent for. */
export const OWNER_EVENTS = ['created', 'answered', 'edited'];
export const MAX_WEBHOOKS = 3;
// A push of many new notes still makes few subrequests: the Worker free plan allows 50 a request.
const MAX_DELIVERIES_PER_SAVE = 5;
const SEND_TIMEOUT_MS = 4_000;
// Saves that announce, per person: far above what a person writes, far below what could bother a receiver.
const SEND_LIMIT = 60;
const SEND_WINDOW_MS = 600_000;
const SECRET_PREFIX = 'whsec_';
const SIGNATURE_PREFIX = 'sha256=';
const USER_AGENT = 'wordsmith-webhook';
const HTTPS = 'https:';
const USER_ACTOR = 'user';
const FAILED = 0;
// Addresses that can only be a machine on someone's own network, which a public Worker has no business calling.
const PRIVATE_HOST = /^(localhost|.*\.(local|localhost|internal|lan|home|test))$|^[\d.]+$|[:[\]]/i;
// Our own sites and Cloudflare's preview hosts: a webhook must never be a way to call DOGS from inside Cloudflare.
const OWN_DOMAINS = ['dogs.red', 'workers.dev', 'pages.dev'];
const TRAILING_DOT = /\.+$/;

export { MAX_WEBHOOK_URL };

/** @typedef {{ id: string, type: string, note: Record<string, any>, at: number }} OwnerEvent */

/**
 * The address as it will be called, or a 400 that says what is wrong with it.
 * @param {unknown} input
 * @returns {URL}
 */
export function cleanWebhookUrl(input) {
  if (typeof input !== 'string' || !input.trim() || input.length > MAX_WEBHOOK_URL) throw new HttpError(400, `Give the address to call (up to ${MAX_WEBHOOK_URL} characters)`);
  let url;
  try {
    url = new URL(input.trim());
  } catch {
    throw new HttpError(400, 'That is not a web address');
  }
  if (url.protocol !== HTTPS) throw new HttpError(400, 'The address must start with https://');
  if (url.username || url.password) throw new HttpError(400, 'Put no user name or password in the address');
  // "localhost." and "wordsmith.dogs.red.." are the same hosts as without the dots.
  const host = url.hostname.toLowerCase().replace(TRAILING_DOT, '');
  if (!host.includes('.') || PRIVATE_HOST.test(host)) throw new HttpError(400, 'The address must be a public host name');
  const ownSite = host === APP_HOST || SHORT_HOSTS.includes(host) || OWN_DOMAINS.some((domain) => host === domain || host.endsWith(`.${domain}`));
  if (ownSite) throw new HttpError(400, 'The address cannot be one of our own sites');
  return url;
}

/**
 * Saves a new webhook and returns its public row with the signing secret, which is shown once.
 * @param {Record<string, any>} env
 * @param {string} userId
 * @param {string} name
 * @param {URL} url
 */
export async function createWebhook(env, userId, name, url) {
  if (!env.TOKEN_ENCRYPTION_KEY) throw new HttpError(503, 'Webhooks are not set up on this server');
  const secret = randomToken(SECRET_PREFIX);
  const host = url.hostname.toLowerCase().replace(TRAILING_DOT, '');
  const row = { id: crypto.randomUUID(), name, host, created_at: Date.now(), last_sent_at: null, last_status: null };
  // The count and the insert are one statement, so two adds at the same moment cannot both slip under the limit.
  const result = await env.DB.prepare(`INSERT INTO webhooks (id, user_id, name, host, url_sealed, secret_sealed, created_at)
    SELECT ?, ?, ?, ?, ?, ?, ? WHERE (SELECT COUNT(*) FROM webhooks WHERE user_id = ?) < ?`)
    .bind(row.id, userId, row.name, row.host, await encryptText(url.href, env.TOKEN_ENCRYPTION_KEY), await encryptText(secret, env.TOKEN_ENCRYPTION_KEY), row.created_at,
      userId, MAX_WEBHOOKS).run();
  if (!result.meta.changes) throw new HttpError(400, `Remove a webhook first (limit ${MAX_WEBHOOKS})`);
  return { webhook: row, secret };
}

/**
 * The person's own events out of one save, in the shape sendWebhooks takes. Agents' and GitHub's events, and
 * anything about a note in the trash, are left out.
 * @param {{ id: string, type: string, actorType: string, note: Record<string, any>, at: number }[]} events
 * @returns {OwnerEvent[]}
 */
export function ownerEvents(events) {
  return events.filter((event) => event.actorType === USER_ACTOR && OWNER_EVENTS.includes(event.type) && !event.note.deleted_at);
}

/**
 * Calls every webhook of this person once per event and notes how the last call went. Never throws for a
 * receiver that is down or slow: the note is already saved, and a missed ping is the receiver's to catch up on.
 * @param {Record<string, any>} env
 * @param {string} userId
 * @param {OwnerEvent[]} events
 * @param {typeof fetch} [send]
 */
export async function sendWebhooks(env, userId, events, send = fetch) {
  if (!events.length || !env.TOKEN_ENCRYPTION_KEY) return;
  const { results } = await env.DB.prepare('SELECT id, url_sealed, secret_sealed FROM webhooks WHERE user_id = ?').bind(userId).all();
  if (!results.length) return;
  try {
    await rateLimit(env, `webhook-send:${userId}`, SEND_LIMIT, SEND_WINDOW_MS);
  } catch {
    return;
  }
  // In parallel, so one slow receiver cannot use up the time the others need; each sends its events in order.
  await Promise.allSettled(results.map(async (hook) => {
    let status = FAILED;
    try {
      const url = await decryptText(String(hook.url_sealed), env.TOKEN_ENCRYPTION_KEY);
      const secret = await decryptText(String(hook.secret_sealed), env.TOKEN_ENCRYPTION_KEY);
      for (const event of events.slice(0, MAX_DELIVERIES_PER_SAVE)) {
        const body = JSON.stringify({ event: event.type, note_id: event.note.id, project_id: event.note.project_id ?? null, state: event.note.state,
          actor_type: USER_ACTOR, at: event.at, delivery: event.id });
        const response = await send(url, { method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(SEND_TIMEOUT_MS), body,
          headers: { 'Content-Type': 'application/json', 'User-Agent': USER_AGENT, 'X-Wordsmith-Event': event.type, 'X-Wordsmith-Delivery': event.id,
            'X-Wordsmith-Signature': SIGNATURE_PREFIX + await hmacSha256(secret, body) } });
        status = response.status;
        // The answer is never read; letting it go frees the connection for the next call.
        await response.body?.cancel();
        // A refusal stops this receiver's run, so Settings shows it instead of a later success hiding it.
        if (status < OK_FROM || status >= OK_BELOW) break;
      }
    } catch {
      status = FAILED;
    }
    await env.DB.prepare('UPDATE webhooks SET last_sent_at = ?, last_status = ? WHERE id = ?').bind(Date.now(), status, hook.id).run();
  }));
}
