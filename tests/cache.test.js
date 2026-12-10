// Security gate 10: cache poisoning.
// Signed-in answers must never be kept by a shared cache, and the one page Wordsmith caches at the edge (a public
// note, /n/<id>) must be built only from its URL and the note, never from a header a caller can set, so a poisoned
// copy cannot be stored and served to the next visitor.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { sha256 } from '../api/lib/crypto.js';
import { fakeD1 } from './fake-d1.js';

// The Worker imports JSON and CSS the way Wrangler's bundler allows; teach Node both (as tests/isolation.test.js).
registerHooks({
  resolve(specifier, context, nextResolve) {
    const found = nextResolve(specifier, context);
    if (found.url.endsWith('.json')) return { ...found, importAttributes: { ...context.importAttributes, type: 'json' } };
    return found;
  },
  load(url, context, nextLoad) {
    if (!url.endsWith('.css')) return nextLoad(url, context);
    const text = readFileSync(fileURLToPath(url), 'utf8');
    return { format: 'module', source: `export default ${JSON.stringify(text)};`, shortCircuit: true };
  },
});

/** The edge cache, as Workers' caches.default: keyed by URL. Every put is recorded. */
const stored = new Map();
/** @type {any} */ (globalThis).caches = {
  default: {
    /** @param {Request} request */
    async match(request) {
      const hit = stored.get(request.url);
      return hit ? hit.clone() : undefined;
    },
    /** @param {Request} request @param {Response} response */
    async put(request, response) {
      stored.set(request.url, response);
    },
  },
};
const { default: worker } = await import('../api/worker.js');

const ORIGIN = 'https://wordsmith.dogs.red';
const EVIL = 'evil.example';
const DB = fakeD1();
const ENV = { DB, ASSETS: { fetch: () => new Response('asset') } };
/** @type {Promise<any>[]} */
const pending = [];
const CTX = { /** @param {Promise<any>} promise */ waitUntil(promise) { pending.push(promise); } };
/** Headers a caller can set that some servers wrongly trust for the page's own address. */
const SPOOFED = {
  'X-Forwarded-Host': EVIL,
  'X-Forwarded-Proto': 'http',
  'X-Host': EVIL,
  'X-Original-URL': `https://${EVIL}/n/x`,
  'X-Rewrite-URL': `https://${EVIL}/n/x`,
  Forwarded: `host=${EVIL};proto=http`,
};

/** @type {{ session: string, token: string }} */
let me;
/** @type {string} */
let publicId;
/** @type {string} */
let privateId;

/** @param {string} path @param {Record<string, string>} [headers] @param {string} [method] @param {any} [body] */
async function call(path, headers = {}, method = 'GET', body) {
  const request = new Request(ORIGIN + path, {
    method,
    headers: { Origin: ORIGIN, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const response = await worker.fetch(request, ENV, CTX);
  await Promise.all(pending.splice(0));
  return { status: response.status, cache: response.headers.get('Cache-Control') || '', text: await response.text() };
}

before(async () => {
  const now = Date.now();
  DB.raw.prepare('INSERT INTO users (id, email, name, created_at) VALUES (?, ?, ?, ?)').run('writer', 'writer@example.com', 'Writer', now);
  me = { session: 'wss_session_of_writer', token: 'ws_pat_token_of_writer' };
  DB.raw.prepare('INSERT INTO sessions (token_hash, user_id, user_agent, created_at, expires_at) VALUES (?, ?, ?, ?, ?)')
    .run(await sha256(me.session), 'writer', 'test', now, now + 86_400_000);
  DB.raw.prepare('INSERT INTO api_tokens (id, user_id, name, token_hash, prefix, created_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run('tok-writer', 'writer', 'test agent', await sha256(me.token), 'ws_pat_', now);
  const auth = { Authorization: `Bearer ${me.token}` };
  const shown = await call('/api/v1/features', auth, 'POST', { title: 'Shown to all', body: 'a public plan' });
  const kept = await call('/api/v1/features', auth, 'POST', { title: 'Kept to me', body: 'a private plan' });
  assert.ok(shown.status < 300 && kept.status < 300, `${shown.text} ${kept.text}`);
  publicId = JSON.parse(shown.text).feature.id;
  privateId = JSON.parse(kept.text).feature.id;
  DB.raw.prepare('UPDATE notes SET public = 1 WHERE id = ?').run(publicId);
});

test('every signed-in answer is private and never stored', async () => {
  const auth = { Authorization: `Bearer ${me.token}`, ...SPOOFED };
  const paths = ['/api/v1', '/api/v1/context', '/api/v1/features', '/api/v1/features?state=requested', `/api/v1/notes/${publicId}`,
    '/api/v1/notes?q=plan', '/api/v1/events', '/api/v1/projects', '/api/notes', '/api/me'];
  let answered = 0;
  for (const path of paths) {
    const answer = await call(path, auth);
    if (answer.status === 404) continue;
    if (answer.status === 200) answered += 1;
    assert.match(answer.cache, /no-store/, `${path} (${answer.status}) is not no-store: "${answer.cache}"`);
    assert.match(answer.cache, /private/, `${path} (${answer.status}) is not private: "${answer.cache}"`);
    assert.equal(answer.text.includes(EVIL), false, `${path} echoes a spoofed host`);
  }
  assert.ok(answered >= 7, `only ${answered} of ${paths.length} routes answered`);
  const refused = await call('/api/v1/features', { Authorization: 'Bearer ws_pat_wrong' });
  assert.equal(refused.status, 401);
  assert.match(refused.cache, /no-store/);
  assert.equal([...stored.keys()].some((url) => url.includes('/api/')), false, 'no API answer went into the edge cache');
});

test('a public note page is built from its URL alone, whatever headers come with it', async () => {
  stored.clear();
  const first = await call(`/n/${publicId}`, SPOOFED);
  assert.equal(first.status, 200);
  assert.match(first.cache, /^public, max-age=\d+$/);
  assert.equal(first.text.includes(EVIL), false, 'no spoofed host in the page');
  assert.ok(first.text.includes(`${ORIGIN}/n/${publicId}`), 'canonical address is the real one');
  assert.equal(first.text.includes('http://'), false, 'no downgraded links');
  assert.deepEqual([...stored.keys()], [`${ORIGIN}/n/${publicId}`]);
  // The next visitor, with no odd headers, gets the same clean page from the cache
  const next = await call(`/n/${publicId}`);
  assert.equal(next.text, first.text);
});

test('a query string cannot get into the cached page', async () => {
  stored.clear();
  const marker = '"><script>alert(1)</script>';
  const answer = await call(`/n/${publicId}?ref=${encodeURIComponent(marker)}`);
  assert.equal(answer.status, 200);
  assert.equal(answer.text.includes('<script>'), false);
  assert.equal(answer.text.includes('alert(1)'), false);
  assert.ok(answer.text.includes(`<link rel="canonical" href="${ORIGIN}/n/${publicId}">`), 'canonical drops the query');
});

test('a private or missing note is a plain 404 that is never stored', async () => {
  stored.clear();
  for (const id of [privateId, '0123456789abcdef0123456789abcdef', 'not-an-id']) {
    const answer = await call(`/n/${id}`, SPOOFED);
    assert.equal(answer.status, 404, id);
    assert.equal(answer.cache, 'no-store', id);
    assert.equal(answer.text.includes('private plan'), false);
  }
  assert.equal(stored.size, 0, 'nothing kept for a note nobody may see');
});
