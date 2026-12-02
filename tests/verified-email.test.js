// Security gate 4: an unverified email never takes or joins an account. Sign-ins go through upsertUserForProfile on
// the real schema (every migration, in Node's SQLite). The attack: someone signs up first with an unverified copy of
// your address, then waits for your real, verified sign-in to be linked into their account.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { upsertUserForProfile } from '../api/lib/users.js';
import { fakeD1 } from './fake-d1.js';

const DB = fakeD1();
const ENV = { DB };
const VICTIM = 'dana@example.com';

/** @param {string} id @param {string | null} email @param {boolean} verified */
const profile = (id, email, verified) => ({ providerUserId: id, email, emailVerified: verified, name: id, avatarUrl: null, accessToken: null });

test('a sign-in with an unverified copy of an address never receives that address owner\'s later sign-ins', async () => {
  const squatter = await upsertUserForProfile(ENV, 'apple', profile('apple-squatter', VICTIM, false), null, true);
  assert.ok(squatter, 'the squatter gets an account of their own');
  const dana = await upsertUserForProfile(ENV, 'github', profile('github-dana', VICTIM, true), null, true);
  assert.ok(dana);
  assert.notEqual(dana, squatter, 'the verified sign-in is not linked into the account an unverified sign-in made');

  // The real owner's second provider, verified, in another case: linked to the real owner.
  const again = await upsertUserForProfile(ENV, 'google', profile('google-dana', 'Dana@Example.com', true), null, true);
  assert.equal(again, dana);

  // A second unverified sign-in with the address links to no one.
  const other = await upsertUserForProfile(ENV, 'google', profile('google-other', VICTIM, false), null, true);
  assert.ok(other && other !== dana && other !== squatter);
  const holders = /** @type {any[]} */ (DB.raw.prepare('SELECT DISTINCT user_id FROM identities WHERE lower(email) = ? AND email_verified = 1').all(VICTIM));
  assert.deepEqual(holders.map((row) => row.user_id), [dana], 'only the real owner holds the address verified');
});

test('while sign-up is closed, an unverified address cannot get in through someone else\'s account', async () => {
  const owner = await upsertUserForProfile(ENV, 'github', profile('github-owner', 'owner@example.com', true), null, true);
  const intruder = await upsertUserForProfile(ENV, 'apple', profile('apple-intruder', 'owner@example.com', false), null, false);
  assert.equal(intruder, null, 'no account is made and none is borrowed');
  const linked = await upsertUserForProfile(ENV, 'google', profile('google-owner', 'owner@example.com', true), null, false);
  assert.equal(linked, owner, 'the owner\'s own verified second provider still links while sign-up is closed');
});
