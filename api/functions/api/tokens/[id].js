// PATCH /api/tokens/:id { color?, can_create?, can_update?, can_delete? } - the color every note this token creates takes
// (COLORS in src/lib/models.js), and what the token may do, from its very next request.
// DELETE /api/tokens/:id - revokes an agent API token immediately.
import { requireAuth } from '../../../lib/auth.js';
import { HttpError, json, readJson } from '../../../lib/http.js';
import { rateLimit } from '../../../lib/rate-limit.js';
import { keyPermissions } from '../../../lib/tokens.js';
import { COLORS } from '../../../../src/lib/models.js';

// Changes only: revoking a key must always work.
const EDIT_LIMIT = 300;
const EDIT_WINDOW_MS = 600_000;

/** @param {{ request: Request, env: Record<string, any>, params: { id: string } }} context */
export async function onRequestPatch(context) {
  const { user } = await requireAuth(context);
  await rateLimit(context.env, `token-edit:${user.id}`, EDIT_LIMIT, EDIT_WINDOW_MS);
  const input = await readJson(context.request);
  const { color } = input;
  if (color !== undefined && !COLORS.includes(color)) throw new HttpError(400, `color must be one of ${COLORS.join(', ')}`);
  /** @type {Record<string, string | number>} */
  const changes = Object.fromEntries(Object.entries(keyPermissions(input)).map(([column, allowed]) => [column, Number(allowed)]));
  if (color !== undefined) changes.color = color;
  const columns = Object.keys(changes);
  if (!columns.length) throw new HttpError(400, 'Send color, can_create, can_update or can_delete');
  const result = await context.env.DB.prepare(`UPDATE api_tokens SET ${columns.map((column) => `${column} = ?`).join(', ')} WHERE id = ? AND user_id = ? AND revoked_at IS NULL`)
    .bind(...Object.values(changes), context.params.id, user.id).run();
  if (!result.meta.changes) throw new HttpError(404, 'Token not found');
  return json({ ok: true });
}

/** @param {{ request: Request, env: Record<string, any>, params: { id: string } }} context */
export async function onRequestDelete(context) {
  const { user } = await requireAuth(context);
  const result = await context.env.DB.prepare('UPDATE api_tokens SET revoked_at = ? WHERE id = ? AND user_id = ? AND revoked_at IS NULL')
    .bind(Date.now(), context.params.id, user.id).run();
  if (!result.meta.changes) throw new HttpError(404, 'Token not found');
  return json({ ok: true });
}
