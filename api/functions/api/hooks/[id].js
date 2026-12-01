// DELETE /api/hooks/:id - removes an outgoing webhook; nothing is sent to it again.
import { requireAuth } from '../../../lib/auth.js';
import { HttpError, json } from '../../../lib/http.js';

/** @param {{ request: Request, env: Record<string, any>, params: { id: string } }} context */
export async function onRequestDelete(context) {
  const { user } = await requireAuth(context);
  const result = await context.env.DB.prepare('DELETE FROM webhooks WHERE id = ? AND user_id = ?').bind(context.params.id, user.id).run();
  if (!result.meta.changes) throw new HttpError(404, 'Webhook not found');
  return json({ ok: true });
}
