// What an agent API key may do. Three settings, each of which can only take away from the one before:
//   the key       api_tokens.can_*      create, update, delete everywhere (Settings)
//   the project   projects.agent_rules  read, create, update, delete in one project, per key (project settings)
//   the note      notes.agent_access    which keys may change one note (the note itself)
// getAuth reads the first two with the key, so checking them costs no queries. Only keys are limited: actor.key is
// missing for the signed-in app and for GitHub, and every check here lets those through.
// A project a key can't read doesn't exist for it: its notes, designs and events are left out or answer 404.
// saveNotes (notes.js) runs these checks for every note write; everything else calls them directly.
import { READ_PERMISSION } from '../../src/lib/models.js';
import { HttpError } from './http.js';

const FORBIDDEN = 403;
const KEY_FORBIDDEN = 'key_forbidden';
const NOTE_LOCKED = 'note_locked';
// Text a key without delete access may rewrite but not blank out.
const KEPT_TEXT = ['title', 'name', 'body', 'description', 'analysis'];
const STATUS = 'status';
const NOTE_TEXT = ['title', 'body'];
// The same for the boxes and arrows of a design.
const BOX_TEXT = ['title', 'text'];
const ARROW_TEXT = ['label'];

/** @typedef {'create' | 'update' | 'delete'} Permission one of KEY_PERMISSIONS in src/lib/models.js */
/** @typedef {import('./notes.js').Actor} Actor */
/** projects: what is taken away in each project that has rules, by project id. @typedef {{ id: string, projects: Record<string, string[]> } & Record<Permission, boolean>} AgentKey */

/** @param {Actor} actor @param {string | null | undefined} projectId @param {string} permission */
const deniedByProject = (actor, projectId, permission) => Boolean(projectId && actor.key?.projects[projectId]?.includes(permission));

/** Whether the caller may see what's in this project (null: no project). @param {Actor} actor @param {string | null | undefined} projectId */
export const canRead = (actor, projectId) => !deniedByProject(actor, projectId, READ_PERMISSION);

/**
 * What GET /api/v1 tells a key about itself: its access, and what single projects take away. Projects it can't read are
 * left out, ids included.
 * @param {AgentKey} key
 */
export const describeKey = (key) => ({ ...key, projects: Object.fromEntries(Object.entries(key.projects).filter(([, deny]) => deny.length && !deny.includes(READ_PERMISSION))) });

/** The ids of the projects where the caller may not do this, as JSON for outsideSql. @param {Actor} actor @param {string} permission */
export function deniedProjects(actor, permission) {
  return JSON.stringify(Object.keys(actor.key?.projects ?? {}).filter((id) => deniedByProject(actor, id, permission)));
}

/** SQL that drops rows in the projects bound at `param` (deniedProjects). @param {string} column @param {string} [param] */
export const outsideSql = (column, param = '?') => ` AND (${column} IS NULL OR ${column} NOT IN (SELECT value FROM json_each(${param})))`;

/**
 * Throws 403 unless the caller may do this, in this project when there is one.
 * @param {Actor} actor @param {Permission} permission @param {string | null} [projectId] @param {string} [what] the refused action, for the message
 */
export function requirePermission(actor, permission, projectId = null, what = permission) {
  if (!actor.key) return;
  if (!actor.key[permission]) throw new HttpError(FORBIDDEN, `This API key can't ${what}: its "${permission}" access is off. Only the owner can change that, in Settings.`, KEY_FORBIDDEN);
  if (deniedByProject(actor, projectId, permission)) throw new HttpError(FORBIDDEN, `This API key can't ${what} in this project: its "${permission}" access is off there. Only the owner can change that, in the project's settings.`, KEY_FORBIDDEN);
}

/** Whether the note's own setting lets the caller change it. @param {Actor} actor @param {Record<string, any>} note API-shaped */
const openTo = (actor, note) => !actor.key || note.agent_access === 'any' || (note.agent_access === 'chosen' && note.agent_keys.includes(actor.key.id));

/**
 * A note without the owner's access settings (they hold the ids of other keys). `writable` says what they mean for the
 * caller: whether it may change this note.
 * @param {Actor} actor @param {Record<string, any>} note API-shaped
 */
export function withoutAccess(actor, { agent_access, agent_keys, ...note }) {
  const allowed = !actor.key || (actor.key.update && !deniedByProject(actor, note.project_id, 'update'));
  return { ...note, writable: allowed && openTo(actor, { agent_access, agent_keys }) };
}

/** Throws 403 unless the caller may change this note. @param {Actor} actor @param {Record<string, any>} note API-shaped @param {Permission} [permission] what the change takes: deleting a file needs delete, not update */
export function requireNoteAccess(actor, note, permission = 'update') {
  if (!actor.key) return;
  requirePermission(actor, permission, note.project_id);
  if (openTo(actor, note)) return;
  throw new HttpError(FORBIDDEN, 'The owner made this note read-only for this API key. Only they can change that, in the note.', NOTE_LOCKED);
}

/** Moving a note or design: it disappears from one project, which takes delete there, and is added to the other. @param {Actor} actor @param {string | null} from @param {string | null} to */
export function requireMove(actor, from, to) {
  if (from === to) return;
  if (from) requirePermission(actor, 'delete', from, 'take things out of a project');
  if (to) requirePermission(actor, 'create', to);
}

/**
 * Blanking text out is deleting it. A status comes and goes with the work, so clearing it is fine unless it's all the
 * note says: the app discards an empty note.
 * @param {Actor} actor @param {Record<string, any>} before @param {Record<string, any>} after
 */
export function requireTextKept(actor, before, after) {
  const gone = (/** @type {string} */ field) => String(before[field] ?? '').trim() && !String(after[field] ?? '').trim();
  const blanked = KEPT_TEXT.find(gone) ?? (gone(STATUS) && !NOTE_TEXT.some((field) => String(after[field] ?? '').trim()) ? STATUS : '');
  if (blanked) requirePermission(actor, 'delete', before.project_id, `blank out the ${blanked}`);
}

/**
 * A design's boxes and arrows: leaving one out deletes it, and so does blanking its text.
 * @param {Actor} actor @param {Record<string, any>} before @param {Record<string, any>} after both API-shaped, edges between existing boxes only
 */
export function requireDrawingKept(actor, before, after) {
  const boxes = new Map(after.nodes.map((/** @type {any} */ node) => [node.id, node]));
  const arrows = new Map(after.edges.map((/** @type {any} */ edge) => [`${edge.from}>${edge.to}`, edge]));
  const lost = (/** @type {any} */ was, /** @type {any} */ now, /** @type {string[]} */ fields) => !now || fields.some((field) => String(was[field] ?? '').trim() && !String(now[field] ?? '').trim());
  const removed = before.nodes.some((/** @type {any} */ node) => lost(node, boxes.get(node.id), BOX_TEXT))
    || before.edges.some((/** @type {any} */ edge) => lost(edge, arrows.get(`${edge.from}>${edge.to}`), ARROW_TEXT));
  if (removed) requirePermission(actor, 'delete', before.project_id, 'remove boxes or arrows, or blank out their text');
}

/**
 * SQL that keeps only the notes the caller may change, with its bound values: requireNoteAccess for a query.
 * @param {Actor} actor
 * @returns {{ sql: string, binds: string[] }}
 */
export function noteAccessFilter(actor) {
  if (!actor.key) return { sql: '', binds: [] };
  return {
    sql: `${outsideSql('project_id')} AND (agent_access = 'any' OR (agent_access = 'chosen' AND EXISTS (SELECT 1 FROM json_each(notes.agent_keys) WHERE value = ?)))`,
    binds: [deniedProjects(actor, 'update'), actor.key.id],
  };
}
