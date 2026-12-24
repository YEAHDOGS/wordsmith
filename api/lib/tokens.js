// The can_* permission columns of an agent API token, shared by the /api/tokens routes.
import { HttpError } from './http.js';
import { KEY_PERMISSIONS } from '../../src/lib/models.js';

const BAD_REQUEST = 400;
const COLUMNS = KEY_PERMISSIONS.map((permission) => `can_${permission}`);

/** The permission columns a request sets. Only real booleans count, so "false" can't switch one on. @param {Record<string, any>} input @returns {Record<string, boolean>} */
export function keyPermissions(input) {
  const sent = COLUMNS.filter((column) => input[column] !== undefined);
  const bad = sent.find((column) => typeof input[column] !== 'boolean');
  if (bad) throw new HttpError(BAD_REQUEST, `${bad} must be true or false`);
  return Object.fromEntries(sent.map((column) => [column, input[column]]));
}

/** A token row as the app reads it: the 0/1 columns as booleans. @param {Record<string, any>} row */
export const toKey = (row) => ({ ...row, ...Object.fromEntries(COLUMNS.map((column) => [column, Boolean(row[column])])) });
