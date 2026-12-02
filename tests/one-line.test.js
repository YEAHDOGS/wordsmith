// oneLine (src/lib/autosize.js): pasted line breaks in a title or status become one space, and fast on long text.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { oneLine } from '../src/lib/autosize.js';

test('each line break and the spaces around it become one space; other spaces stay', () => {
  assert.equal(oneLine('first line\nsecond'), 'first line second');
  assert.equal(oneLine('a  \r\n\r\n  b'), 'a b');
  assert.equal(oneLine('keep  two\tspaces'), 'keep  two\tspaces');
  assert.equal(oneLine('\nleading and trailing\n'), ' leading and trailing ');
});

test('a long run of spaces with no break is quick', () => {
  const start = performance.now();
  oneLine(`${'\t'.repeat(200_000)}x`);
  assert.ok(performance.now() - start < 100);
});
