// A project's rules for agent API keys (projects.agent_rules): [{ key, deny }], where key is an api_tokens id or
// ALL_KEYS (every key without a rule of its own, including ones made later) and deny lists PROJECT_PERMISSIONS taken
// away there. Rules only take away: a key never gets more than its own access from Settings. The server
// (api/lib/permissions.js) and project settings both read them here.
import { ALL_KEYS, PROJECT_PERMISSIONS, READ_PERMISSION } from './models.js';

/** @typedef {{ key: string, deny: string[] }} AgentRule */

/** What a key may not do in a project. Without read, nothing else is possible either. @param {AgentRule[]} rules @param {string} key @returns {string[]} */
export function deniedIn(rules, key) {
  const deny = (rules.find((rule) => rule.key === key) ?? rules.find((rule) => rule.key === ALL_KEYS))?.deny ?? [];
  return deny.includes(READ_PERMISSION) ? [...PROJECT_PERMISSIONS] : deny;
}

/** Whether `rules` take away everything `others` do, from every key. @param {AgentRule[]} rules @param {AgentRule[]} others */
const covers = (rules, others) => [ALL_KEYS, ...[...rules, ...others].map((rule) => rule.key)]
  .every((key) => deniedIn(others, key).every((permission) => deniedIn(rules, key).includes(permission)));

/** Whether a project with `rules` is closed to more than one with `others`, and open to nothing that one is closed to. @param {AgentRule[]} rules @param {AgentRule[]} others */
export const isStricter = (rules, others) => covers(rules, others) && !covers(others, rules);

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
