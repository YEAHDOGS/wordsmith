// Security gate 2: over-long names and fields. Every text a signed-in person or an agent can send is tried with a
// 300,000 character value (well under the 2 MB body cap, far over every field's own cap). Each route must answer
// without crashing, and whatever it keeps must fit that field's cap. Then the whole database is read back: no text
// column anywhere holds more than its cap, so one oversized field cannot grow a row past what the app can sync.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { sha256 } from '../api/lib/crypto.js';
import { fakeD1 } from './fake-d1.js';
import { MAX_ANALYSIS, MAX_BODY, MAX_CONTEXT, MAX_MISSION, MAX_NAME, MAX_NODE_TEXT, MAX_STATUS, MAX_TITLE, MAX_TRANSCRIPT } from '../src/lib/models.js';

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
const HUGE = 'w'.repeat(300_000);
const LONG = 'q'.repeat(10_000);

/** @param {string} id */
async function person(id) {
  const now = Date.now();
  DB.raw.prepare('INSERT INTO users (id, email, name, created_at) VALUES (?, ?, ?, ?)').run(id, `${id}@example.com`, id, now);
  const session = `wss_session_of_${id}`;
  const token = `ws_pat_token_of_${id}`;
  DB.raw.prepare('INSERT INTO sessions (token_hash, user_id, user_agent, created_at, expires_at) VALUES (?, ?, ?, ?, ?)')
    .run(await sha256(session), id, 'test', now, now + 86_400_000);
  DB.raw.prepare('INSERT INTO api_tokens (id, user_id, name, token_hash, prefix, created_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(`tok-${id}`, id, 'test agent', await sha256(token), 'ws_pat_', now);
  return { id, session, token };
}

/** @param {string} bearer @param {string} method @param {string} path @param {any} [body] @param {Record<string, string>} [headers] */
async function call(bearer, method, path, body, headers = {}) {
  const request = new Request(ORIGIN + path, {
    method,
    headers: { Authorization: `Bearer ${bearer}`, Origin: ORIGIN, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const response = await worker.fetch(request, ENV, CTX);
  const text = await response.text();
  /** @type {any} */
  let data = text;
  try { data = JSON.parse(text); } catch { /* not JSON */ }
  return { status: response.status, data, text };
}

/** @type {{ id: string, session: string, token: string }} */
let me;
/** @type {any} */
let ticket;

before(async () => {
  me = await person('long-writer');
  const project = await call(me.token, 'POST', '/api/v1/projects', { name: 'plain' });
  assert.ok(project.status < 300, `project: ${project.status} ${project.text}`);
  const filed = await call(me.token, 'POST', '/api/v1/features', { title: 'A ticket', body: 'short', project: 'plain' });
  assert.ok(filed.status < 300, `feature: ${filed.status} ${filed.text}`);
  ticket = filed.data.feature;
});

/** Answers without a crash: a 2xx that kept a capped value, or a 4xx that kept nothing. */
function fine(/** @type {{ status: number, text: string }} */ answer, /** @type {string} */ what) {
  assert.ok(answer.status < 500, `${what} answered ${answer.status}: ${answer.text.slice(0, 200)}`);
}

/** @param {string} id */
const note = (id) => /** @type {any} */ (DB.raw.prepare('SELECT * FROM notes WHERE id = ?').get(id));

test('filing a feature or a note with huge text keeps it inside its caps', async () => {
  for (const path of ['/api/v1/features', '/api/v1/notes']) {
    const answer = await call(me.token, 'POST', path, { title: HUGE, body: HUGE, project: 'plain', labels: [LONG, LONG] });
    fine(answer, path);
    const id = answer.data?.feature?.id ?? answer.data?.note?.id;
    if (answer.status >= 300 || !id) continue;
    const row = note(id);
    assert.ok(row.title.length <= MAX_TITLE, `${path} title kept ${row.title.length}`);
    assert.ok(row.body.length <= MAX_BODY, `${path} body kept ${row.body.length}`);
  }
});

test('changing a ticket with huge text keeps each field inside its cap', async () => {
  const tries = [
    { title: HUGE },
    { body: HUGE },
    { status: HUGE },
    { ask: HUGE },
    { pr_url: HUGE },
    { labels: [LONG] },
    { column: LONG },
  ];
  for (const change of tries) fine(await call(me.token, 'PATCH', `/api/v1/notes/${ticket.id}`, change), `PATCH ${Object.keys(change)}`);
  for (let i = 0; i < 3; i++) fine(await call(me.token, 'PATCH', `/api/v1/notes/${ticket.id}`, { body_append: HUGE }), 'body_append');
  const row = note(ticket.id);
  assert.ok(row.title.length <= MAX_TITLE, `title kept ${row.title.length}`);
  assert.ok(row.body.length <= MAX_BODY, `body kept ${row.body.length}`);
  assert.ok(String(row.status ?? '').length <= MAX_STATUS, `status kept ${String(row.status).length}`);
  assert.ok(String(row.ask ?? '').length <= MAX_BODY, `ask kept ${String(row.ask).length}`);
  fine(await call(me.token, 'POST', `/api/v1/notes/${ticket.id}/analysis`, { difficulty: 2, batch: HUGE, analysis: HUGE }), 'analysis');
  fine(await call(me.token, 'POST', `/api/v1/notes/${ticket.id}/analysis`, { analysis_append: HUGE }), 'analysis_append');
  const rated = note(ticket.id);
  assert.ok(String(rated.analysis ?? '').length <= MAX_ANALYSIS, `analysis kept ${String(rated.analysis).length}`);
  assert.ok(String(rated.batch ?? '').length <= MAX_NAME, `batch kept ${String(rated.batch).length}`);
});

test('projects, designs, labels, tokens and the standing context keep inside their caps', async () => {
  fine(await call(me.token, 'POST', '/api/v1/projects', { name: HUGE, description: HUGE }), 'project');
  const named = await call(me.token, 'POST', '/api/v1/projects', { name: 'described', description: HUGE });
  fine(named, 'project description');
  fine(await call(me.token, 'POST', '/api/v1/diagrams', { name: HUGE, description: HUGE, nodes: [{ title: HUGE, text: HUGE }], edges: [] }), 'diagram');
  fine(await call(me.token, 'POST', '/api/v1/diagrams', { name: 'Plain', description: 'd', nodes: [{ title: 'a', text: HUGE }, { title: 'b' }], edges: [{ from: 'a', to: 'b', label: HUGE }] }), 'diagram edge');
  fine(await call(me.session, 'POST', '/api/tokens', { name: HUGE }), 'token');
  fine(await call(me.session, 'PUT', '/api/v1/context', { body: HUGE }), 'context');
  fine(await call(me.token, 'POST', '/api/v1/notes', { title: 'x', body: 'y' }, { 'X-Agent-Session': LONG }), 'agent session header');
  for (const row of /** @type {any[]} */ (DB.raw.prepare('SELECT * FROM projects').all())) {
    assert.ok(String(row.name).length <= MAX_NAME, `project name kept ${String(row.name).length}`);
    assert.ok(String(row.description ?? '').length <= MAX_MISSION, `mission kept ${String(row.description).length}`);
  }
});

test('searching and listing with a huge query answers quickly', async () => {
  for (const path of [`/api/v1/notes?q=${LONG}`, `/api/v1/features?q=${LONG}&batch=${LONG}&project=${LONG}`, `/api/v1/tapes?q=${LONG}`, `/api/v1/events?since=${LONG}&after=${LONG}`]) {
    const started = performance.now();
    fine(await call(me.token, 'GET', path), path.slice(0, 30));
    assert.ok(performance.now() - started < 2_000, `${path.slice(0, 30)} took too long`);
  }
});

test('a refusal never repeats more than a short piece of what was sent', async () => {
  const tries = [
    ['GET', `/api/v1/features?project=${LONG}`, undefined],
    ['PATCH', `/api/v1/notes/${ticket.id}`, { column: LONG }],
    ['POST', '/api/v1/diagrams', { name: 'Edges', nodes: [{ title: 'a' }], edges: [{ from: 'a', to: LONG }] }],
    ['POST', '/api/v1/diagrams', { name: 'Twice', nodes: [{ title: LONG }, { title: 'b' }], edges: [{ from: LONG, to: 'b' }, { from: LONG, to: 'b' }] }],
  ];
  for (const [method, path, body] of tries) {
    const answer = await call(me.token, /** @type {string} */ (method), /** @type {string} */ (path), body);
    assert.ok(answer.status >= 400 && answer.status < 500, `${method} ${String(path).slice(0, 30)} answered ${answer.status}`);
    assert.ok(answer.text.length < 400, `${method} ${String(path).slice(0, 30)} answered ${answer.text.length} characters`);
  }
  const provider = await worker.fetch(new Request(`${ORIGIN}/api/auth/${LONG}/start`), ENV, CTX);
  assert.ok((await provider.text()).length < 400, 'an unknown sign-in provider is not repeated back');
});

test('nothing anywhere in the database grew past the largest field cap', () => {
  const tables = /** @type {any[]} */ (DB.raw.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE 'd1_%'").all());
  const ceiling = Math.max(MAX_BODY, MAX_CONTEXT, MAX_TRANSCRIPT);
  const over = [];
  for (const { name } of tables) {
    for (const row of /** @type {any[]} */ (DB.raw.prepare(`SELECT * FROM "${name}"`).all())) {
      for (const [column, value] of Object.entries(row)) {
        if (typeof value === 'string' && value.length > ceiling) over.push(`${name}.${column} = ${value.length}`);
        if (typeof value === 'string' && value.includes('w'.repeat(MAX_NODE_TEXT + 1)) && /node|diagram/.test(name) && !/json|nodes|edges/.test(column)) over.push(`${name}.${column} holds a long run`);
      }
    }
  }
  assert.deepEqual(over, []);
});
