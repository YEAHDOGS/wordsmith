import test from 'node:test';
import assert from 'node:assert/strict';
import { slideTo, keyTo, rimPlace } from '../src/lib/dial.js';

test('a slide moves one row per row height, kept inside the list', () => {
  assert.equal(slideTo(2, 0, 40, 6), 2);
  assert.equal(slideTo(2, 19, 40, 6), 2, 'under half a row stays');
  assert.equal(slideTo(2, 21, 40, 6), 3);
  assert.equal(slideTo(2, -85, 40, 6), 0);
  assert.equal(slideTo(2, 900, 40, 6), 5, 'never past the last');
  assert.equal(slideTo(2, -900, 40, 6), 0, 'never before the first');
  assert.equal(slideTo(0, 50, 0, 3), 2, 'a zero row height does not divide by zero');
  assert.equal(slideTo(0, 50, 40, 0), 0);
});

test('keys move the choice and stop at the ends', () => {
  assert.equal(keyTo('ArrowDown', 0, 3), 1);
  assert.equal(keyTo('ArrowUp', 0, 3), 0);
  assert.equal(keyTo('PageDown', 1, 3), 2);
  assert.equal(keyTo('Home', 2, 3), 0);
  assert.equal(keyTo('End', 0, 3), 2);
  assert.equal(keyTo('a', 0, 3), null);
  assert.equal(keyTo('ArrowDown', 0, 0), null);
});

test('rows curve away from the chosen one and stop at the rim', () => {
  const middle = rimPlace(0, 3);
  assert.deepEqual(middle, { y: 0, x: 0, scale: 1, opacity: 1 });
  const below = rimPlace(1, 3);
  const above = rimPlace(-1, 3);
  assert.ok(below && above);
  assert.ok(below.y > 0 && above.y < 0 && Math.abs(below.y + above.y) < 1e-9, 'the same distance up and down');
  const far = rimPlace(3, 3);
  assert.ok(far && far.x > below.x && far.scale < below.scale && far.opacity < below.opacity, 'further rows curve back, shrink and fade');
  assert.ok(far.y > below.y, 'rows keep their order');
  assert.equal(rimPlace(4, 3), null);
});
