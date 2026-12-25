// PATCH /api/access/:table/:id { set, was } - what agent keys may do in a project (agent_rules) or to a note (agent_access,
// agent_keys): the ACCESS_FIELDS in src/lib/models.js. Only the signed-in app can call it, never a key.
// was: those fields as the owner saw them. If they changed since, nothing is saved and the answer is 409 with the
// current ones, so a change made from an old screen can't undo a limit set on another device.
// Answers { access: { id, updated_at, ...fields } }.
import { requireAuth } from '../../../../lib/auth.js';
import { HttpError, json, readJson } from '../../../../lib/http.js';
import { rateLimit } from '../../../../lib/rate-limit.js';
import { dbValue, toApi } from '../../../../lib/rows.js';
import { ACCESS_CHANGED, ACCESS_FIELDS, ALL_KEYS, MODELS, cleanRow, isId } from '../../../../../src/lib/models.js';

const BAD_REQUEST = 400;
const NOT_FOUND = 404;
const CONFLICT = 409;
const ACCESS_LIMIT = 300;
const ACCESS_WINDOW_MS = 600_000;
/** The field that lists keys, by table. @type {Record<string, string>} */
const KEY_LISTS = { projects: 'agent_rules', notes: 'agent_keys' };

/** @param {{ request: Request, env: Record<string, any>, params: { table: string, id: string } }} context */
export async function onRequestPatch(context) {
  const { env, params: { table, id } } = context;
  const { user } = await requireAuth(context);
  if (!Object.hasOwn(ACCESS_FIELDS, table) || !isId(id)) throw new HttpError(NOT_FOUND, 'Not found');
  await rateLimit(env, `access:${user.id}`, ACCESS_LIMIT, ACCESS_WINDOW_MS);
  const fields = ACCESS_FIELDS[table];
  const { set, was } = await readJson(context.request);
  const pick = (/** @type {any} */ from) => Object.fromEntries(fields.filter((field) => from?.[field] !== undefined).map((field) => [field, from[field]]));
  /** @type {Record<string, any>} */ let next;
  /** @type {Record<string, any>} */ let before;
  try {
    next = cleanRow(/** @type {any} */ (table), await dropRevoked(env, user.id, table, pick(set)));
    before = cleanRow(/** @type {any} */ (table), pick(was));
  } catch (error) {
    throw new HttpError(BAD_REQUEST, /** @type {Error} */ (error).message);
  }
  const columns = Object.keys(next);
  if (!columns.length || fields.some((field) => !(field in before))) throw new HttpError(BAD_REQUEST, `Send set (${fields.join(', ')}) and was (all of them, as they were)`);

  const shown = ['id', 'updated_at', ...fields].join(', ');
  // One statement checks and writes, so of two changes made at the same moment only one goes through.
  const saved = await env.DB.prepare(`UPDATE ${table} SET ${columns.map((column) => `${column} = ?`).join(', ')}, updated_at = ?
    WHERE id = ? AND user_id = ? AND deleted_at IS NULL AND ${fields.map((field) => `${field} = ?`).join(' AND ')} RETURNING ${shown}`)
    .bind(...columns.map((column) => dbValue(column, next[column])), Date.now(), id, user.id, ...fields.map((field) => dbValue(field, before[field]))).first();
  if (saved) return json({ access: toApi(saved) });
  const current = await env.DB.prepare(`SELECT ${shown} FROM ${table} WHERE id = ? AND user_id = ? AND deleted_at IS NULL`).bind(id, user.id).first();
  if (!current) throw new HttpError(NOT_FOUND, 'Not found');
  return json({ error: 'This was changed on another device. It now shows how it is; change it again if you still want to.', code: ACCESS_CHANGED, access: toApi(current) }, CONFLICT);
}

/**
 * Takes revoked keys out of a key list that outgrew its cap. Only they can fill it: an account has at most MAX_KEYS
 * working keys, and only the server knows for sure which those are.
 * @param {Record<string, any>} env @param {string} userId @param {string} table @param {Record<string, any>} set
 */
async function dropRevoked(env, userId, table, set) {
  const field = KEY_LISTS[table];
  if (!Array.isArray(set[field]) || set[field].length <= /** @type {any} */ (MODELS[table][field]).max) return set;
  const { results } = await env.DB.prepare('SELECT id FROM api_tokens WHERE user_id = ? AND revoked_at IS NULL').bind(userId).all();
  const working = new Set([ALL_KEYS, ...results.map((/** @type {any} */ token) => token.id)]);
  return { ...set, [field]: set[field].filter((/** @type {any} */ item) => working.has(item?.key ?? item)) };
}
