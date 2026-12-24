// GET /api/attachments/:id - streams the file (streamFile in api/lib/attachments.js: Range requests, cached for a year).
// DELETE /api/attachments/:id - removes it from R2 and tombstones the row.
import { requireAuth } from '../../../lib/auth.js';
import { bucket, release, streamFile } from '../../../lib/attachments.js';
import { HttpError, json } from '../../../lib/http.js';
import { actorFor } from '../../../lib/notes.js';
import { canRead, requireNoteAccess } from '../../../lib/permissions.js';
import { toApi } from '../../../lib/rows.js';
import { TRIAL_ENDED, isId } from '../../../../src/lib/models.js';

const PAYMENT_REQUIRED = 402;

/**
 * The attachment and who asked. Reading is open to a locked account's own session (the data export, src/lib/data-export.js);
 * deleting is not, and neither is an agent token of a locked account.
 * @param {{ request: Request, env: Record<string, any>, params: { id: string } }} context @param {boolean} [allowLocked]
 */
async function load(context, allowLocked = false) {
  const auth = await requireAuth(context, { allowToken: true, allowLocked });
  if (!auth.user.plan && auth.via === 'token') throw new HttpError(PAYMENT_REQUIRED, 'Your free trial has ended. Subscribe to DOGS to keep using wordsmith.', TRIAL_ENDED);
  if (!isId(context.params.id)) throw new HttpError(400, 'Bad id');
  const row = await context.env.DB.prepare('SELECT * FROM attachments WHERE id = ? AND user_id = ? AND deleted_at IS NULL')
    .bind(context.params.id, auth.user.id).first();
  if (!row) throw new HttpError(404, 'Attachment not found');
  const actor = actorFor(auth);
  if (!actor.key) return { auth, actor, row, note: null };
  // Only a key can be kept out of a note, so only a key's request looks the note up. Purging blanks a note's limits just
  // before its files go, so a purged note's files are already gone for keys.
  const note = await context.env.DB.prepare('SELECT project_id, agent_access, agent_keys FROM notes WHERE id = ? AND user_id = ? AND purged_at IS NULL').bind(row.note_id, auth.user.id).first();
  if (!note || !canRead(actor, note.project_id)) throw new HttpError(404, 'Attachment not found');
  return { auth, actor, row, note: toApi(note) };
}

/** @param {{ request: Request, env: Record<string, any>, params: { id: string } }} context */
export async function onRequestGet(context) {
  const { row } = await load(context, true);
  return streamFile(context, { key: String(row.r2_key), size: Number(row.size), type: String(row.type), name: String(row.name), etag: String(row.id) });
}

/** @param {{ request: Request, env: Record<string, any>, params: { id: string } }} context */
export async function onRequestDelete(context) {
  const { env } = context;
  const files = bucket(env);
  const { auth, actor, row, note } = await load(context);
  if (note) requireNoteAccess(actor, note, 'delete');
  await files.delete(row.r2_key);
  const now = Date.now();
  const deleted = await env.DB.prepare(`UPDATE attachments
    SET note_id = '', r2_key = '', name = '', type = '', size = 0, deleted_at = ?, updated_at = ?
    WHERE id = ? AND user_id = ? AND deleted_at IS NULL RETURNING id`)
    .bind(now, now, row.id, auth.user.id).first();
  // A trash purge or another delete may have won after load(); only the winner erases metadata and releases storage.
  if (!deleted) return json({ ok: true });
  await env.DB.prepare(`INSERT INTO note_events (id, user_id, note_id, type, actor_type, actor_name, data, created_at)
    SELECT ?, ?, ?, ?, ?, ?, ?, ?
    WHERE EXISTS (SELECT 1 FROM notes WHERE id = ? AND user_id = ? AND purged_at IS NULL)`)
    .bind(crypto.randomUUID(), auth.user.id, row.note_id, 'detached', actor.type, actor.name, JSON.stringify({ attachment_id: row.id, name: row.name }), now, row.note_id, auth.user.id).run();
  await release(env, Number(row.size));
  return json({ ok: true });
}
