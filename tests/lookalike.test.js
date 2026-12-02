// Security gate 20: look-alike accounts. Accounts are keyed by each provider's account id, never by a typed name, so
// the risk is in email matching: linking a sign-in to an account, and a Buy Me a Coffee membership to an account.
// A look-alike address (a Cyrillic letter, a fullwidth letter, a zero-width space) must stay a different address, and
// the same address in another case must stay the same one, on the real schema (every migration, in Node's SQLite).
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { upsertUserForProfile } from '../api/lib/users.js';
import { createSession, getAuth } from '../api/lib/auth.js';
import { fakeD1 } from './fake-d1.js';

const DB = fakeD1();
const ENV = { DB };
const ORIGIN = 'https://wordsmith.dogs.red';

/** @param {string} id @param {string} email */
const verified = (id, email) => ({ providerUserId: id, email, emailVerified: true, name: id, avatarUrl: null, accessToken: null });

/** Joins Buy Me a Coffee the way api/functions/api/webhooks/bmc.js keeps it: trimmed and lowercased in JavaScript. @param {string} email */
function member(email) {
  const now = Date.now();
  DB.raw.prepare("INSERT INTO memberships (email, level_id, level_name, status, event_at, updated_at) VALUES (?, NULL, 'Supporter', 'active', ?, ?)")
    .run(email.trim().toLowerCase(), now, now);
}

/** The plan the server gives the account, past its free trial. @param {string} userId */
async function planOf(userId) {
  DB.raw.prepare('UPDATE users SET created_at = 0 WHERE id = ?').run(userId);
  const session = await createSession(ENV, userId, new Request(ORIGIN));
  const auth = await getAuth(new Request(`${ORIGIN}/api/auth/session`, { headers: { Authorization: `Bearer ${session}` } }), ENV);
  return auth?.user.plan ?? null;
}

/** @type {string} */
let dana;

before(async () => {
  dana = /** @type {string} */ (await upsertUserForProfile(ENV, 'github', verified('github-dana', 'dana@example.com'), null, true));
  member('dana@example.com');
});

test('the real owner holds the membership, in any letter case', async () => {
  assert.ok(await planOf(dana), 'the membership gives a plan');
  assert.equal(await upsertUserForProfile(ENV, 'google', verified('google-dana', 'DANA@Example.COM'), null, true), dana);
});

test('look-alike addresses are other people: no link, no membership', async () => {
  const lookalikes = [
    'dаna@example.com', // Cyrillic a
    'dana@exаmple.com', // Cyrillic a in the domain
    'ｄana@example.com', // fullwidth d
    'dana@example.com​', // zero-width space at the end
    'dana​@example.com', // zero-width space inside
    'dana@example.com.', // trailing dot
  ];
  for (const [i, email] of lookalikes.entries()) {
    const id = await upsertUserForProfile(ENV, 'apple', verified(`apple-lookalike-${i}`, email), null, true);
    assert.ok(id && id !== dana, `${JSON.stringify(email)} was linked to the real account`);
    assert.equal(await planOf(/** @type {string} */ (id)), null, `${JSON.stringify(email)} borrowed the membership`);
  }
});

test('a capital letter outside A to Z still finds its membership', async () => {
  member('ünal@example.com'); // as the webhook keeps "Ünal@example.com"
  const unal = /** @type {string} */ (await upsertUserForProfile(ENV, 'google', verified('google-unal', 'ÜNAL@example.com'), null, true));
  assert.ok(await planOf(unal), 'SQLite lower() alone folds only A to Z');
  assert.equal(await upsertUserForProfile(ENV, 'github', verified('github-unal', 'ünal@EXAMPLE.com'), null, true), unal);
});
