// Pull request status from GitHub: polled for open PRs on demand, pushed instantly by the webhook.
import { decryptText } from './crypto.js';
import { USER_AGENT } from './oauth.js';
import { noteAccessFilter } from './permissions.js';
import { saveNotes } from './notes.js';
import { safeJson, toApi } from './rows.js';

const GITHUB_API = 'https://api.github.com';
const GITHUB_ACTOR = /** @type {const} */ ({ type: 'github', name: 'github' });
// Open PRs are re-checked at most this often per note, and at most MAX_NOTES_PER_REFRESH notes per call.
const RECHECK_MS = 120_000;
const MAX_NOTES_PER_REFRESH = 10;
// A private repo's webhook checks each account's own access with one GitHub call; at most this many accounts per event.
const MAX_PRIVATE_WEBHOOK_USERS = 20;

/**
 * The GitHub credential for a user and where it came from: their own sign-in token ('sign-in'), else the Worker's shared
 * GITHUB_TOKEN secret ('shared'), else none (public repos only). A stored sign-in token that can't be decrypted
 * (TOKEN_ENCRYPTION_KEY changed or missing) falls back to the shared one, and says so in the Worker logs.
 * @param {Record<string, any>} env @param {string} userId
 * @returns {Promise<{ token: string | null, source: 'sign-in' | 'shared' | 'none' }>}
 */
export async function githubCredential(env, userId) {
  const row = await env.DB.prepare("SELECT access_token FROM identities WHERE user_id = ? AND provider = 'github' AND access_token IS NOT NULL").bind(userId).first();
  if (row?.access_token) {
    try {
      if (!env.TOKEN_ENCRYPTION_KEY) throw new Error('TOKEN_ENCRYPTION_KEY is not set');
      return { token: await decryptText(String(row.access_token), env.TOKEN_ENCRYPTION_KEY), source: 'sign-in' };
    } catch (error) {
      console.warn(`GitHub sign-in token for user ${userId} could not be decrypted (${/** @type {Error} */ (error).message}); using GITHUB_TOKEN`);
    }
  }
  return env.GITHUB_TOKEN ? { token: env.GITHUB_TOKEN, source: 'shared' } : { token: null, source: 'none' };
}

/**
 * Fetches one PR and returns its current state, or null when GitHub can't be reached.
 * @param {string | null} token
 * @param {{ repo: string, number: number }} pr
 * @param {boolean} publicOnly true unless the token is the user's own: the shared GITHUB_TOKEN must not read private repos
 */
export async function fetchPullRequest(token, pr, publicOnly) {
  /** @type {Record<string, string>} */
  const headers = { Accept: 'application/vnd.github+json', 'User-Agent': USER_AGENT };
  if (token) headers.Authorization = `Bearer ${token}`;
  const response = await fetch(`${GITHUB_API}/repos/${pr.repo}/pulls/${pr.number}`, { headers });
  if (!response.ok) return null;
  const data = await response.json();
  if (publicOnly && data.base?.repo?.private) return null;
  const mergedAt = data.merged_at ? Date.parse(data.merged_at) : null;
  return { title: String(data.title || '').slice(0, 300), state: mergedAt ? 'merged' : data.state === 'closed' ? 'closed' : 'open', merged_at: mergedAt };
}

/**
 * Re-checks open PRs on a user's features and saves any that changed (which can auto-complete the feature).
 * @param {Record<string, any>} env
 * @param {string} userId
 * @param {string[]} [noteIds] limit to these notes and skip the recheck delay
 * @param {import('./notes.js').Actor} [actor] who asked: notes its key may not change are left alone
 */
export async function refreshPullRequests(env, userId, noteIds, actor) {
  const now = Date.now();
  const access = actor ? noteAccessFilter(actor) : { sql: '', binds: [] };
  const query = noteIds?.length
    ? env.DB.prepare(`SELECT * FROM notes WHERE user_id = ? AND id IN (${noteIds.map(() => '?').join(', ')})`).bind(userId, ...noteIds)
    : env.DB.prepare(
      `SELECT * FROM notes WHERE user_id = ? AND kind = 'feature' AND deleted_at IS NULL AND pull_requests LIKE '%"state":"open"%'
       AND (prs_checked_at IS NULL OR prs_checked_at < ?)${access.sql} ORDER BY prs_checked_at ASC LIMIT ?`,
    ).bind(userId, now - RECHECK_MS, ...access.binds, MAX_NOTES_PER_REFRESH);
  const { results } = await query.all();
  if (!results.length) return [];

  const { token, source } = await githubCredential(env, userId);
  const changes = [];
  /** @type {string[]} */
  const unchanged = [];
  for (const row of results) {
    const before = toApi(row);
    const prs = await Promise.all(before.pull_requests.map(async (/** @type {any} */ pr) => {
      if (pr.state !== 'open') return pr;
      const latest = await fetchPullRequest(token, pr, source !== 'sign-in');
      return latest ? { ...pr, ...latest } : pr;
    }));
    if (JSON.stringify(prs) === JSON.stringify(before.pull_requests)) unchanged.push(before.id);
    else changes.push({ before, patch: { pull_requests: prs, prs_checked_at: now } });
  }
  // Nothing new on GitHub (the usual case): only stamp the check time. updated_at stays, so devices don't re-download
  // the note and no edit is recorded; a full save is kept for PRs that really moved.
  if (unchanged.length) {
    await env.DB.prepare(`UPDATE notes SET prs_checked_at = ? WHERE user_id = ? AND id IN (${unchanged.map(() => '?').join(', ')})`)
      .bind(now, userId, ...unchanged).run();
  }
  return changes.length ? saveNotes(env, userId, GITHUB_ACTOR, changes) : [];
}

/**
 * Applies a pull_request webhook payload to every note that links that PR.
 * @param {Record<string, any>} env
 * @param {Record<string, any>} payload
 */
export async function applyPullRequestWebhook(env, payload) {
  const pull = payload.pull_request;
  if (!pull?.html_url) return 0;
  const url = String(pull.html_url);
  const mergedAt = pull.merged_at ? Date.parse(pull.merged_at) : null;
  const state = mergedAt ? 'merged' : pull.state === 'closed' ? 'closed' : 'open';
  // instr, not LIKE: D1 rejects LIKE patterns over 50 bytes and PR URLs are longer.
  const { results } = await env.DB.prepare('SELECT * FROM notes WHERE deleted_at IS NULL AND instr(pull_requests, ?) > 0').bind(JSON.stringify(url)).all();

  /** @type {Map<string, any[]>} */
  const byUser = new Map();
  for (const row of results) {
    const before = toApi(row);
    const prs = safeJson(row.pull_requests, []).map((/** @type {any} */ pr) => (pr.url === url ? { ...pr, state, merged_at: mergedAt, title: String(pull.title || pr.title).slice(0, 300) } : pr));
    const list = byUser.get(row.user_id) ?? [];
    list.push({ before, patch: { pull_requests: prs, prs_checked_at: Date.now() } });
    byUser.set(row.user_id, list);
  }
  // Knowing a pull request's URL is not permission to see it. For a private repo (or one the payload doesn't mark
  // public), an account gets the update only if its own GitHub sign-in can read that pull request.
  const isPrivate = payload.repository?.private !== false;
  const pr = { repo: String(pull.base?.repo?.full_name || payload.repository?.full_name || ''), number: Number(pull.number) };
  let applied = 0;
  for (const [userId, changes] of [...byUser].slice(0, isPrivate ? MAX_PRIVATE_WEBHOOK_USERS : byUser.size)) {
    if (isPrivate) {
      const { token, source } = await githubCredential(env, userId);
      if (source !== 'sign-in' || !(await fetchPullRequest(token, pr, false))) continue;
    }
    await saveNotes(env, userId, GITHUB_ACTOR, changes);
    applied += changes.length;
  }
  return applied;
}
