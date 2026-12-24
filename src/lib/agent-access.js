// A project's rules for agent API keys (projects.agent_rules): [{ key, deny }], where key is an api_tokens id or
// ALL_KEYS (every key without a rule of its own, including ones made later) and deny lists PROJECT_PERMISSIONS taken
// away there. Rules only take away: a key never gets more than its own access from Settings. The server
// (api/lib/permissions.js) and project settings both read them here.
import { ACCESS_EDITED, ACCESS_FIELDS, ALL_KEYS, PROJECT_PERMISSIONS, READ_PERMISSION } from './models.js';

/** @typedef {{ key: string, deny: string[] }} AgentRule */

/** The list columns among ACCESS_FIELDS, and which key each item is about. @type {Record<string, (item: any) => string>} */
const KEY_OF = { agent_rules: (rule) => rule?.key, agent_keys: (id) => id };

/** What a key may not do in a project. Without read, nothing else is possible either. @param {AgentRule[]} rules @param {string} key @returns {string[]} */
export function deniedIn(rules, key) {
  const deny = (rules.find((rule) => rule.key === key) ?? rules.find((rule) => rule.key === ALL_KEYS))?.deny ?? [];
  return deny.includes(READ_PERMISSION) ? [...PROJECT_PERMISSIONS] : deny;
}

/**
 * The rules after switching one permission for one key (or ALL_KEYS). Turning read off turns everything off; turning
 * anything on turns read on. A key set back to what ALL_KEYS says loses its own rule and follows that one again.
 * @param {AgentRule[]} rules @param {string} key @param {string} permission @param {boolean} on @returns {AgentRule[]}
 */
export function withRule(rules, key, permission, on) {
  const now = deniedIn(rules, key);
  const deny = PROJECT_PERMISSIONS.filter((item) => {
    if (on) return now.includes(item) && item !== permission && item !== READ_PERMISSION;
    return now.includes(item) || item === permission || permission === READ_PERMISSION;
  });
  const others = rules.filter((rule) => rule.key !== key);
  const fallback = key === ALL_KEYS ? [] : deniedIn(others, ALL_KEYS);
  const same = PROJECT_PERMISSIONS.every((item) => deny.includes(item) === fallback.includes(item));
  return same ? others : [...others, { key, deny }];
}

/**
 * What an edit changes in ACCESS_FIELDS: a column's name, or for a list one "column:key" per key added, changed or removed.
 * @param {string} table @param {Record<string, any>} current @param {Record<string, any>} patch @returns {string[]}
 */
export function accessEdits(table, current, patch) {
  return (ACCESS_FIELDS[table] ?? []).filter((field) => field in patch).flatMap((field) => {
    const keyOf = KEY_OF[field];
    if (!keyOf) return [field];
    const before = new Map((current[field] ?? []).map((/** @type {any} */ item) => [keyOf(item), JSON.stringify(item)]));
    const after = new Map(patch[field].map((/** @type {any} */ item) => [keyOf(item), JSON.stringify(item)]));
    return [...new Set([...before.keys(), ...after.keys()])].filter((key) => before.get(key) !== after.get(key)).map((key) => `${field}:${key}`);
  });
}

/**
 * A pushed row with ACCESS_FIELDS taken from the stored one, except where the device says it edited them. Builds from
 * before ACCESS_EDITED never edit agent access, but do move notes between projects, so their project is taken as sent.
 * @param {string} table @param {Record<string, any>} stored @param {Record<string, any>} row @returns {Record<string, any>}
 */
export function mergeAccess(table, stored, row) {
  const edits = Array.isArray(row[ACCESS_EDITED]) ? row[ACCESS_EDITED] : null;
  const merged = { ...row };
  for (const field of ACCESS_FIELDS[table] ?? []) {
    const keyOf = KEY_OF[field];
    if (!(field in row) || (!keyOf && (edits ? edits.includes(field) : field === 'project_id'))) continue;
    const edited = (/** @type {any} */ item) => Boolean(edits?.includes(`${field}:${keyOf(item)}`));
    if (!keyOf || !edits?.some((edit) => String(edit).startsWith(`${field}:`))) merged[field] = stored[field];
    // Not a list: left as sent, for cleanRow to refuse.
    else if (Array.isArray(row[field])) merged[field] = [...stored[field].filter((/** @type {any} */ item) => !edited(item)), ...row[field].filter(edited)];
  }
  return merged;
}
