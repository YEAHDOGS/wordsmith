// GET /api/hooks - your outgoing webhooks (never the address or the secret, only the host name).
// POST /api/hooks { name, url } - saves one and returns its signing secret exactly once.
// Signed-in people only: an agent token can never add an address that its owner's notes are announced to.
import { requireAuth } from '../../../lib/auth.js';
import { HttpError, json, readJson } from '../../../lib/http.js';
import { rateLimit } from '../../../lib/rate-limit.js';
import { cleanWebhookUrl, createWebhook } from '../../../lib/webhooks.js';
import { MAX_NAME } from '../../../../src/lib/models.js';

const CREATE_LIMIT = 20;
const CREATE_WINDOW_MS = 3_600_000;

/** @param {{ request: Request, env: Record<string, any> }} context */
export async function onRequestGet(context) {
  const { user } = await requireAuth(context);
  const { results } = await context.env.DB.prepare(
    'SELECT id, name, host, created_at, last_sent_at, last_status FROM webhooks WHERE user_id = ? ORDER BY created_at DESC',
  ).bind(user.id).all();
  return json({ webhooks: results });
}

/** @param {{ request: Request, env: Record<string, any> }} context */
export async function onRequestPost(context) {
  const { user } = await requireAuth(context);
  const { env, request } = context;
  await rateLimit(env, `webhook:${user.id}`, CREATE_LIMIT, CREATE_WINDOW_MS);
  const { name, url } = await readJson(request);
  const cleanName = typeof name === 'string' ? name.trim().slice(0, MAX_NAME) : '';
  if (!cleanName) throw new HttpError(400, 'Give the webhook a name, like "t3 code"');
  return json(await createWebhook(env, user.id, cleanName, cleanWebhookUrl(url)), 201);
}
