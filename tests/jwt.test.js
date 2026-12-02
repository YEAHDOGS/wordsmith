// Security gate 8: JWT algorithm confusion. Wordsmith never trusts a JWT a caller sends: sessions and agent tokens are
// random secrets looked up by their hash. Forged tokens (alg none, HS256 signed with a guessable key, an RS256 header)
// as a bearer or a session cookie get a 401 from every signed-in route, and nothing is created.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createHmac } from 'node:crypto';
import { fakeD1 } from './fake-d1.js';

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
const { default: worker } = await import('../api/worker.js');

const ORIGIN = 'https://wordsmith.dogs.red';
const DB = fakeD1();
const ENV = { DB, ASSETS: { fetch: () => new Response('asset') } };
const CTX = { waitUntil() {} };

const b64 = (/** @type {any} */ value) => Buffer.from(typeof value === 'string' ? value : JSON.stringify(value)).toString('base64url');
const claims = { sub: 'someone', user_id: 'someone', email: 'someone@example.com', exp: Math.floor(Date.now() / 1000) + 3600 };

function forged() {
  const none = `${b64({ alg: 'none', typ: 'JWT' })}.${b64(claims)}.`;
  const hsBody = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64(claims)}`;
  const hs = `${hsBody}.${createHmac('sha256', 'secret').update(hsBody).digest('base64url')}`;
  const rs = `${b64({ alg: 'RS256', typ: 'JWT', kid: 'x' })}.${b64(claims)}.${b64('not a signature')}`;
  return { none, hs, rs, prefixed: `wss_${hs}`, pat: `ws_pat_${hs}` };
}

test('a forged JWT opens nothing, as a bearer or a session cookie', async () => {
  DB.raw.prepare('INSERT INTO users (id, email, name, created_at) VALUES (?, ?, ?, ?)').run('someone', 'someone@example.com', 'someone', Date.now());
  const routes = [['GET', '/api/v1/features'], ['GET', '/api/v1/context'], ['POST', '/api/v1/notes'], ['GET', '/api/auth/session'], ['GET', '/api/export']];
  for (const [name, token] of Object.entries(forged())) {
    for (const [method, path] of routes) {
      for (const headers of [{ Authorization: `Bearer ${token}` }, { Cookie: `ws_session=${token}` }]) {
        const request = new Request(ORIGIN + path, {
          method,
          headers: { ...headers, Origin: ORIGIN, ...(method === 'POST' ? { 'Content-Type': 'application/json' } : {}) },
          body: method === 'POST' ? JSON.stringify({ title: 'planted', body: 'planted' }) : undefined,
        });
        const response = await worker.fetch(request, ENV, CTX);
        const text = await response.text();
        assert.ok(response.status === 401 || (path === '/api/auth/session' && !/someone@example/.test(text)), `${name} ${Object.keys(headers)[0]} ${method} ${path} answered ${response.status}`);
      }
    }
  }
  assert.equal(DB.raw.prepare('SELECT COUNT(*) AS n FROM notes').get()?.n, 0, 'nothing was created');
});
