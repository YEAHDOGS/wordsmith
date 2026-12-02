// Security gate 12: no route lets one person read or change another person's things.
// Two people, each with an app session and an agent token, on a real schema (every migration, in Node's SQLite).
// The first files a project, a ticket and a design; the second then tries each of them by id through every route
// that takes an id, and through the lists and sync, and must get nothing back and change nothing.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { sha256 } from '../api/lib/crypto.js';
import { fakeD1 } from './fake-d1.js';

// The Worker imports JSON and CSS the way Wrangler's bundler allows (JSON with no `with { type: 'json' }`, CSS as
// text); Node needs the attribute for one and does not know the other, so teach it both.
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

/** @param {string} bearer @param {string} method @param {string} path @param {any} [body] */
async function call(bearer, method, path, body) {
  const request = new Request(ORIGIN + path, {
    method,
    headers: { Authorization: `Bearer ${bearer}`, Origin: ORIGIN, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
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
let owner;
/** @type {{ id: string, session: string, token: string }} */
let stranger;
/** @type {any} */
let ticket;
/** @type {any} */
let design;
const SECRET_WORD = 'zebrafinch';

before(async () => {
  owner = await person('owner-a');
  stranger = await person('stranger-b');
  const project = await call(owner.token, 'POST', '/api/v1/projects', { name: 'hidden-garden' });
  assert.ok(project.status < 300, `project: ${project.status} ${project.text}`);
  const filed = await call(owner.token, 'POST', '/api/v1/features', { title: `Private ${SECRET_WORD} plan`, body: `only for the owner ${SECRET_WORD}`, project: 'hidden-garden' });
  assert.ok(filed.status < 300, `feature: ${filed.status} ${filed.text}`);
  ticket = filed.data.feature;
  assert.ok(ticket.id, 'the ticket has an id');
  const drawn = await call(owner.token, 'POST', '/api/v1/diagrams', { name: `Design ${SECRET_WORD}`, description: `drawn for ${SECRET_WORD}` });
  assert.ok(drawn.status < 300, `design: ${drawn.status} ${drawn.text}`);
  design = drawn.data.diagram ?? drawn.data;
  assert.ok(design.id, 'the design has an id');
  const context = await call(owner.session, 'PUT', '/api/v1/context', { body: `standing ${SECRET_WORD}` });
  assert.ok(context.status < 300, `context: ${context.status} ${context.text}`);
});

/** The owner's row as it is in the database, to prove a refused write changed nothing. */
function ticketRow() {
  return /** @type {any} */ (DB.raw.prepare('SELECT * FROM notes WHERE id = ?').get(ticket.id));
}

test('the owner can read their own ticket (the setup works)', async () => {
  const mine = await call(owner.token, 'GET', `/api/v1/notes/${ticket.id}`);
  assert.equal(mine.status, 200, mine.text);
  assert.match(mine.text, new RegExp(SECRET_WORD));
});

test('a stranger reading the ticket by id gets nothing, with a token or a session', async () => {
  for (const bearer of [stranger.token, stranger.session]) {
    for (const path of [`/api/v1/notes/${ticket.id}`, `/api/v1/notes/${ticket.id}/events`, `/api/v1/notes/${ticket.id}/analysis`]) {
      const answer = await call(bearer, 'GET', path);
      assert.ok(answer.status >= 400, `${path} answered ${answer.status}`);
      assert.doesNotMatch(answer.text, new RegExp(SECRET_WORD), path);
    }
  }
});

test('a stranger cannot change, claim or rate the ticket', async () => {
  const before = ticketRow();
  const tries = [
    ['PATCH', `/api/v1/notes/${ticket.id}`, { status: 'taken over', title: 'hijacked', state: 'complete' }],
    ['POST', `/api/v1/notes/${ticket.id}/claim`, {}],
    ['POST', `/api/v1/notes/${ticket.id}/analysis`, { difficulty: 1, batch: 'x', analysis: 'hijacked' }],
  ];
  for (const [method, path, body] of tries) {
    const answer = await call(stranger.token, method, path, body);
    assert.ok(answer.status >= 400, `${method} ${path} answered ${answer.status}`);
    assert.doesNotMatch(answer.text, new RegExp(SECRET_WORD), path);
  }
  assert.deepEqual(ticketRow(), before, 'the ticket is unchanged');
});

test('a stranger pushing a row with the ticket\'s id through sync does not touch the owner\'s ticket', async () => {
  const before = ticketRow();
  const now = Date.now();
  const answer = await call(stranger.session, 'POST', '/api/sync', {
    notes: [{ ...ticket, title: 'hijacked by sync', body: 'hijacked', updated_at: now, deleted_at: now }],
  });
  assert.doesNotMatch(answer.text, new RegExp(SECRET_WORD));
  assert.deepEqual(ticketRow(), before, 'the ticket is unchanged');
  // Refused out loud, not reported as saved, and no "created" entry for it lands in the stranger's timeline.
  assert.deepEqual(answer.data.saved.notes, []);
  assert.deepEqual(answer.data.rejected.map((/** @type {any} */ row) => row.id), [ticket.id]);
  assert.equal(DB.raw.prepare('SELECT COUNT(*) AS n FROM note_events WHERE user_id = ?').get(stranger.id)?.n, 0);
});

test('every synced table refuses an id another person holds', async () => {
  const answer = await call(stranger.session, 'POST', '/api/sync', { diagrams: [{ id: design.id, name: 'hijacked' }] });
  assert.deepEqual(answer.data.rejected.map((/** @type {any} */ row) => row.id), [design.id]);
  assert.equal(/** @type {any} */ (DB.raw.prepare('SELECT name FROM diagrams WHERE id = ?').get(design.id)).name, `Design ${SECRET_WORD}`);
});

test('a stranger cannot empty the ticket out of the owner\'s trash', async () => {
  const before = ticketRow();
  const answer = await call(stranger.session, 'POST', '/api/trash', { notes: [ticket.id] });
  assert.doesNotMatch(answer.text, new RegExp(SECRET_WORD));
  assert.deepEqual(ticketRow(), before, 'the ticket is still there, unchanged');
});

test('the ticket shows in none of the stranger\'s lists, searches, events, sync or export', async () => {
  const reads = [
    [stranger.token, `/api/v1/notes?q=${SECRET_WORD}`],
    [stranger.token, '/api/v1/notes'],
    [stranger.token, '/api/v1/features'],
    [stranger.token, '/api/v1/features?state=requested'],
    [stranger.token, '/api/v1/projects'],
    [stranger.token, '/api/v1/projects/hidden-garden/context'],
    [stranger.token, '/api/v1/batches'],
    [stranger.token, '/api/v1/boards'],
    [stranger.token, '/api/v1/labels'],
    [stranger.token, '/api/v1/events?since=0'],
    [stranger.token, '/api/v1/context'],
    [stranger.token, '/api/v1/diagrams'],
    [stranger.session, '/api/sync?since=0'],
    [stranger.session, '/api/export'],
  ];
  for (const [bearer, path] of reads) {
    const answer = await call(bearer, 'GET', path);
    assert.doesNotMatch(answer.text, new RegExp(SECRET_WORD), `${path} (${answer.status})`);
    assert.ok(!answer.text.includes(ticket.id), `${path} names the owner's ticket`);
    assert.ok(!answer.text.includes(owner.id), `${path} names the owner`);
  }
});

test('a stranger cannot read, change or delete the owner\'s design', async () => {
  const before = DB.raw.prepare('SELECT * FROM diagrams WHERE id = ?').get(design.id);
  for (const [method, body] of [['GET'], ['PATCH', { title: 'hijacked' }], ['DELETE']]) {
    for (const base of ['/api/v1/diagrams/', '/api/v1/designs/']) {
      const answer = await call(stranger.token, /** @type {string} */ (method), base + design.id, body);
      assert.ok(answer.status >= 400, `${method} ${base} answered ${answer.status}`);
      assert.doesNotMatch(answer.text, new RegExp(SECRET_WORD), `${method} ${base}`);
    }
  }
  assert.deepEqual(DB.raw.prepare('SELECT * FROM diagrams WHERE id = ?').get(design.id), before, 'the design is unchanged');
});

test('a stranger cannot attach a file to the owner\'s ticket', async () => {
  const answer = await call(stranger.session, 'POST', `/api/notes/${ticket.id}/attachments`, {});
  assert.ok(answer.status >= 400, `answered ${answer.status}`);
  assert.equal(DB.raw.prepare('SELECT COUNT(*) AS n FROM attachments').get()?.n, 0);
});
