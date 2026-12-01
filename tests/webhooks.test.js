import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readdirSync, readFileSync } from 'node:fs';
import { saveNotes } from '../api/lib/notes.js';
import { cleanWebhookUrl, createWebhook, MAX_WEBHOOKS, sendWebhooks } from '../api/lib/webhooks.js';
import { verifyHmacSha256 } from '../api/lib/crypto.js';

const MIGRATIONS = new URL('../api/migrations/', import.meta.url);
const OWNER = 'test-owner';
const USER = { type: 'user', name: 'test' };
const AGENT = { type: 'agent', name: 'claude' };
const HOOK_URL = 'https://relay.example.com/v1/hooks/abc/secret-token';
const KEY_BYTES = 32;
const ACCEPTED = 202;
const SIGNATURE_PREFIX = 'sha256=';
const SEND_LIMIT = 60;

/** A D1-shaped wrapper over an in-memory SQLite database with every migration applied. */
function openEnv() {
  const db = new DatabaseSync(':memory:');
  for (const file of readdirSync(MIGRATIONS).filter((file) => file.endsWith('.sql')).sort()) {
    db.exec(readFileSync(new URL(file, MIGRATIONS), 'utf8'));
  }
  db.prepare('INSERT INTO users (id, created_at) VALUES (?, ?)').run(OWNER, Date.now());
  const DB = {
    prepare(sql) {
      return { bind(...values) {
        const statement = db.prepare(sql);
        return {
          run: async () => ({ meta: statement.run(...values) }),
          all: async () => ({ results: statement.all(...values) }),
          first: async () => statement.get(...values) ?? null,
        };
      } };
    },
    async batch(statements) {
      const results = [];
      for (const statement of statements) results.push(await statement.all());
      return results;
    },
  };
  return { db, env: { DB, TOKEN_ENCRYPTION_KEY: Buffer.from(crypto.getRandomValues(new Uint8Array(KEY_BYTES))).toString('base64url') } };
}

/** Runs work with fetch replaced by a recorder, and returns what was sent. */
async function recordingFetch(work) {
  const real = globalThis.fetch;
  const sent = [];
  globalThis.fetch = async (url, init) => {
    sent.push({ url, init });
    return new Response(null, { status: ACCEPTED });
  };
  try {
    await work();
  } finally {
    globalThis.fetch = real;
  }
  return sent;
}

test('a webhook address must be a public https host with no credentials', () => {
  assert.equal(cleanWebhookUrl(` ${HOOK_URL} `).href, HOOK_URL);
  for (const bad of ['', 'not a url', 'http://relay.example.com/x', 'https://user:pass@relay.example.com/x', 'https://localhost/x',
    'https://192.168.1.10/x', 'https://[::1]/x', 'https://box/x', 'https://box.local/x', 'https://nas.lan/x',
    'https://localhost./x', 'https://nas.lan./x', 'https://localhost../x', 'https://wordsmith.dogs.red../x', 'https://wordsmith.dogs.red/x', 'https://WORDSMITH.dogs.red./x', 'https://ws.dogs.red/x',
    'https://dogs.red/x', 'https://castle.dogs.red/admin', 'https://wordsmith.example.workers.dev/x', 'https://money24.pages.dev/x']) {
    assert.throws(() => cleanWebhookUrl(bad), { status: 400 }, bad);
  }
});

test('the owner\'s own new note is announced once, signed, without its text; the address is stored sealed', async () => {
  const { db, env } = openEnv();
  try {
    const { webhook, secret } = await createWebhook(env, OWNER, 't3 code', cleanWebhookUrl(HOOK_URL));
    assert.equal(webhook.host, 'relay.example.com');
    const stored = db.prepare('SELECT * FROM webhooks WHERE id = ?').get(webhook.id);
    assert.ok(!JSON.stringify(stored).includes('secret-token') && !JSON.stringify(stored).includes(secret));

    const pending = [];
    const sent = await recordingFetch(async () => {
      await saveNotes(env, OWNER, USER, [{ before: null, patch: { id: 'note-1', title: 'Private title', body: 'Private body' } }], (promise) => pending.push(promise));
      await Promise.all(pending);
    });
    assert.equal(sent.length, 1);
    assert.equal(sent[0].url, HOOK_URL);
    assert.equal(sent[0].init.redirect, 'manual');
    const payload = JSON.parse(sent[0].init.body);
    assert.deepEqual({ event: payload.event, note_id: payload.note_id, actor_type: payload.actor_type }, { event: 'created', note_id: 'note-1', actor_type: 'user' });
    assert.ok(!sent[0].init.body.includes('Private'));
    assert.equal(sent[0].init.headers['X-Wordsmith-Delivery'], payload.delivery);
    const signature = sent[0].init.headers['X-Wordsmith-Signature'];
    assert.ok(signature.startsWith(SIGNATURE_PREFIX));
    assert.ok(await verifyHmacSha256(secret, sent[0].init.body, signature.slice(SIGNATURE_PREFIX.length)));
    assert.equal(db.prepare('SELECT last_status FROM webhooks WHERE id = ?').get(webhook.id).last_status, ACCEPTED);
  } finally {
    db.close();
  }
});

test('agents\' writes, quick repeat edits and trashed notes are never announced; a dead receiver does not break the save', async () => {
  const { db, env } = openEnv();
  try {
    await createWebhook(env, OWNER, 't3 code', cleanWebhookUrl(HOOK_URL));
    const pending = [];
    const background = (promise) => pending.push(promise);
    const sent = await recordingFetch(async () => {
      const [made] = await saveNotes(env, OWNER, AGENT, [{ before: null, patch: { id: 'agent-note', title: 'Filed by an agent' } }], background);
      await saveNotes(env, OWNER, USER, [{ before: made, patch: { title: 'Edited a moment later' } }], background);
      await saveNotes(env, OWNER, USER, [{ before: null, patch: { id: 'binned', title: 'Made and binned', deleted_at: Date.now() } }], background);
      await Promise.all(pending);
    });
    assert.equal(sent.length, 0);

    const real = globalThis.fetch;
    globalThis.fetch = async () => { throw new Error('receiver is down'); };
    try {
      const [saved] = await saveNotes(env, OWNER, USER, [{ before: null, patch: { id: 'note-2', title: 'Still saved' } }], background);
      await Promise.all(pending);
      assert.equal(saved.id, 'note-2');
      assert.equal(db.prepare('SELECT last_status FROM webhooks').get().last_status, 0);
    } finally {
      globalThis.fetch = real;
    }
  } finally {
    db.close();
  }
});

test('a refusal stops that receiver for the save and stays on show; the host is stored clean', async () => {
  const { db, env } = openEnv();
  try {
    const { webhook } = await createWebhook(env, OWNER, 't3 code', cleanWebhookUrl('https://Relay.Example.com./hook'));
    assert.equal(webhook.host, 'relay.example.com');
    const answers = [500, 202, 202];
    let calls = 0;
    const send = async () => new Response(null, { status: answers[calls++] });
    const events = [1, 2, 3].map((i) => ({ id: `event-${i}`, type: 'created', note: { id: `note-${i}`, state: 'requested' }, at: Date.now() }));
    await sendWebhooks(env, OWNER, events, send);
    assert.equal(calls, 1);
    assert.equal(db.prepare('SELECT last_status FROM webhooks').get().last_status, 500);
  } finally {
    db.close();
  }
});

test('a runaway writer stops being announced once the window\x27s limit is spent', async () => {
  const { db, env } = openEnv();
  try {
    await createWebhook(env, OWNER, 't3 code', cleanWebhookUrl(HOOK_URL));
    let calls = 0;
    const send = async () => {
      calls += 1;
      return new Response(null, { status: ACCEPTED });
    };
    const event = { id: 'event', type: 'created', note: { id: 'note', state: 'requested' }, at: Date.now() };
    for (let i = 0; i < SEND_LIMIT + 5; i += 1) await sendWebhooks(env, OWNER, [event], send);
    assert.equal(calls, SEND_LIMIT);
  } finally {
    db.close();
  }
});

test('a person can hold only a few webhooks, and none without the sealing key', async () => {
  const { db, env } = openEnv();
  try {
    for (let i = 0; i < MAX_WEBHOOKS; i += 1) await createWebhook(env, OWNER, `hook ${i}`, cleanWebhookUrl(HOOK_URL));
    await assert.rejects(createWebhook(env, OWNER, 'one too many', cleanWebhookUrl(HOOK_URL)), { status: 400 });
    await assert.rejects(createWebhook({ DB: env.DB }, OWNER, 'no key', cleanWebhookUrl(HOOK_URL)), { status: 503 });
  } finally {
    db.close();
  }
});
