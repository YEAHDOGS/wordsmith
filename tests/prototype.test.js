// Security gate 16: a request body cannot pollute prototypes. A stranger's JSON may carry a
// "__proto__" or "constructor" key; JSON.parse keeps it as an own key, and code that copies
// every key onto an object would then change that object's prototype, or with a deep merge,
// every object's. Wordsmith copies only the fields each model names (cleanRow), so such a key
// never lands anywhere.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanRow, MODELS } from '../src/lib/models.js';

const HOSTILE = '{"__proto__": {"polluted": "yes"}, "constructor": {"prototype": {"polluted": "yes"}}, "prototype": {"polluted": "yes"}}';

test('a synced row keeps only its model fields, whatever keys were sent', () => {
  for (const table of Object.keys(MODELS)) {
    const sent = JSON.parse(HOSTILE);
    const row = cleanRow(/** @type {keyof typeof MODELS} */ (table), sent);
    assert.equal(Object.getPrototypeOf(row), Object.prototype, table);
    assert.deepEqual(Object.keys(row).filter((key) => !(key in MODELS[table])), [], table);
    assert.equal(/** @type {any} */ (row).polluted, undefined, table);
  }
  assert.equal(/** @type {any} */ ({}).polluted, undefined, 'no object anywhere picked it up');
});
