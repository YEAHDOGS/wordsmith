// Offline-first data store. Every edit lands in memory and IndexedDB first, joins an outbox, and syncs to
// Cloudflare in the background: push the outbox, then pull everything changed since the last cursor.
// Sync runs on edits (debounced), on focus, on reconnect, and on a slow poll so agent updates show up.
// Every request counts against Cloudflare's free tier, so sync is frugal: edits wait for a pause in typing, a push
// skips the pull right after it when one ran recently, the poll slows down once you stop using the app and stops
// while it's hidden, and coming back only syncs if the last pull is a little stale. The server answers "nothing
// new" polls with a single small query (api/functions/api/sync.js).
import { api, uploadFile } from './api.js';
import { LocalDb } from './idb.js';
import { prepareForUpload } from './compress.js';
import { diagramBase, mergeDiagram } from './diagram.js';
import { ACCESS_CHANGED, ACCESS_FIELDS, LEGACY_PRIORITY, MAX_NAME, MAX_SYNC_BATCH, MODELS, MOVABLE, MOVED_FROM, NAME_TAKEN, SYNCED_TABLES as SYNCED, newRow, projectKey } from './models.js';
import { topPosition } from './order.js';

const SYNC_DEBOUNCE_MS = 2_500;
// Poll every minute while you're using the app, every five once you've been idle for five.
const POLL_MS = 60_000;
const IDLE_POLL_MS = 300_000;
const IDLE_AFTER_MS = 300_000;
// A push skips its follow-up pull when the last pull is this fresh; focus only syncs when it's older than FOCUS_STALE_MS.
const PULL_AFTER_PUSH_MS = 30_000;
const FOCUS_STALE_MS = 15_000;
const PURGE_SYNC_WAIT_MS = 30_000;
const SYNC_WAIT_POLL_MS = 50;
// The GitHub webhook makes merges instant; this re-check is the fallback for repos without it.
const PR_REFRESH_MS = 600_000;
const ACTIVITY_EVENTS = ['pointerdown', 'keydown'];
const UNAUTHORIZED = 401;
const NOT_FOUND = 404;
const SERVER_ERROR = 500;
// Two requests that cross can differ by this much in the server's timestamps.
const ACCESS_OVERLAP_MS = 5_000;
const NEEDS_CONNECTION = 'Changing what agents may do needs a connection. Nothing was changed.';
const UNCONFIRMED = 'No answer from the server, so this may or may not have been saved. It shows the real setting after the next sync.';
const NOT_SYNCED = "The server doesn't have this yet, or it was deleted. Try again in a moment.";
// A project created offline under a name that's taken is renamed "<name> (2)", (3)... from this number.
const FIRST_COPY = 2;
// An earlier " (n)" is replaced rather than stacked: "Café (2)" becomes "Café (3)", not "Café (2) (2)".
const COPY_SUFFIX = / \(\d+\)$/;
const BLOCKED_UPGRADE = 'Another wordsmith tab is open on an older version. Close or reload it to finish updating.';

/** @typedef {'projects' | 'labels' | 'notes' | 'boards' | 'note_groups' | 'diagrams' | 'tapes'} Table */

/** @param {any} value */
const plain = (value) => JSON.parse(JSON.stringify(value));

/** Just a row's access fields. @param {string} table @param {Record<string, any>} row */
const accessOf = (table, row) => Object.fromEntries((ACCESS_FIELDS[table] ?? []).map((field) => [field, row[field]]));

class Store {
  /** @type {any[]} */ projects = $state([]);
  /** @type {any[]} */ labels = $state([]);
  /** @type {any[]} */ notes = $state([]);
  /** Custom feature boards, one per scope (models.js FEATURES_SCOPE or a project id). @type {any[]} */ boards = $state([]);
  /** Note groups in projects (src/lib/groups.js). @type {any[]} */ note_groups = $state([]);
  /** Design diagrams (src/lib/diagram.js). @type {any[]} */ diagrams = $state([]);
  /** Voice recordings (src/lib/tapes.svelte.js), created by upload and edited through sync. @type {any[]} */ tapes = $state([]);
  /** @type {any[]} */ events = $state([]);
  /** @type {any[]} */ attachments = $state([]);
  /** Uploads in flight: { id, noteId, name, progress, error }. @type {any[]} */ uploads = $state([]);
  syncing = $state(false);
  online = $state(typeof navigator === 'undefined' ? true : navigator.onLine);
  lastSync = $state(0);
  pending = $state(0);
  error = $state('');
  /** Demo mode: read-only sample rows in memory, with no local database, outbox or sync. Every write is refused. */
  demo = $state(false);
  /** When a write was last refused in demo mode; DemoGuard shows a notice for each. */
  refusedAt = $state(0);
  /** Id of the note last made on this device; the board and the notes list scroll it into view. */
  createdNote = $state('');
  /** Called when the server says the session is gone. */
  onUnauthorized = () => {};
  /** Called when the server's signed-in user isn't the one this store opened for (start-up trusted a stale cache). */
  onOtherUser = () => {};

  /** @type {LocalDb | null} */ #db = null;
  /** @type {Map<string, number>} outbox key "table:id" -> local version */ #outbox = new Map();
  /** The last access fields the server gave for a row (setAccess), by "table:id", and the turn they came in. @type {Map<string, { access: Record<string, any>, turn: number }>} */ #access = new Map();
  /** Counts answers about access, so a sync request knows which came after it was sent. */ #accessTurn = 0;
  /** Where the next pull starts if that's before the cursor: it fetches rows changed since an access change again. */ #pullFrom = Infinity;
  #version = 0;
  #cursor = 0;
  #again = false;
  #lastPrRefresh = 0;
  #lastPull = 0;
  /** A full sync (push and pull) was asked for and hasn't run yet. */
  #fullPending = false;
  #userId = '';
  /** Projects renamed after a name clash during the current push (each at most once). */
  #renamed = new Set();
  /** What the server refused in the last push, once the device has settled it (see #push). */ #refused = '';
  /** The server has confirmed it is signed in as #userId; nothing is pushed before that. */
  #verified = false;
  #lastActivity = Date.now();
  /** @type {ReturnType<typeof setTimeout> | undefined} */ #debounce;
  /** @type {ReturnType<typeof setInterval> | undefined} */ #poll;

  #onFocus = () => document.visibilityState === 'visible' && Date.now() - this.#lastPull > FOCUS_STALE_MS && this.sync();
  #onActivity = () => (this.#lastActivity = Date.now());
  /** Every minute: sync if visible and the last pull is older than the active or idle poll interval. */
  #onTick = () => {
    if (document.visibilityState !== 'visible') return;
    const interval = Date.now() - this.#lastActivity > IDLE_AFTER_MS ? IDLE_POLL_MS : POLL_MS;
    if (Date.now() - this.#lastPull >= interval - SYNC_DEBOUNCE_MS) this.sync();
  };
  #onOnline = () => {
    this.online = navigator.onLine;
    if (this.online) this.sync();
  };

  /**
   * Loads the local copy for a user, then syncs. With sample rows (demo mode) it shows those instead, read-only, and
   * never touches IndexedDB or the network.
   * @param {string} userId
   * @param {Partial<Record<Table, any[]>>} [sample]
   */
  async open(userId, sample) {
    this.close();
    this.#access.clear();
    this.#pullFrom = Infinity;
    this.#userId = userId;
    this.demo = Boolean(sample);
    if (sample) {
      this.#db = null;
      Object.assign(this, { projects: [], labels: [], notes: [], boards: [], note_groups: [], diagrams: [], events: [], attachments: [], uploads: [], pending: 0, error: '' }, sample);
      this.lastSync = Date.now();
      return;
    }
    this.#verified = false;
    // An older wordsmith tab holding the local database blocks its upgrade: say so instead of sitting empty.
    this.#db = new LocalDb(userId, () => (this.error = BLOCKED_UPGRADE));
    const [projects, labels, notes, boards, note_groups, diagrams, tapes, events, attachments, cursor, outbox] = await Promise.all([
      this.#db.all('projects'), this.#db.all('labels'), this.#db.all('notes'), this.#db.all('boards'), this.#db.all('note_groups'), this.#db.all('diagrams'), this.#db.all('tapes'), this.#db.all('events'), this.#db.all('attachments'),
      this.#db.getMeta('cursor'), this.#db.getMeta('outbox'),
    ]);
    // Notes cached before migration 20261027040000 only carry the old 0..3 priority; derive the 0..5 level.
    for (const note of notes) note.priority_level ??= Math.max(0, LEGACY_PRIORITY.indexOf(note.priority));
    Object.assign(this, { projects, labels, notes, boards, note_groups, diagrams, tapes, events, attachments });
    this.#cursor = cursor || 0;
    this.#outbox = new Map((outbox || []).map((/** @type {string} */ key) => [key, 0]));
    this.pending = this.#outbox.size;
    addEventListener('online', this.#onOnline);
    addEventListener('offline', this.#onOnline);
    document.addEventListener('visibilitychange', this.#onFocus);
    for (const type of ACTIVITY_EVENTS) addEventListener(type, this.#onActivity, { passive: true });
    this.#poll = setInterval(this.#onTick, POLL_MS);
    this.sync();
  }

  close() {
    removeEventListener('online', this.#onOnline);
    removeEventListener('offline', this.#onOnline);
    document.removeEventListener('visibilitychange', this.#onFocus);
    for (const type of ACTIVITY_EVENTS) removeEventListener(type, this.#onActivity);
    clearInterval(this.#poll);
    clearTimeout(this.#debounce);
  }

  /** Signs out: forget everything on this device. */
  async wipe() {
    this.close();
    await this.#db?.destroy().catch(() => {});
    this.#db = null;
    this.demo = false;
    Object.assign(this, { projects: [], labels: [], notes: [], boards: [], note_groups: [], diagrams: [], tapes: [], events: [], attachments: [], uploads: [], pending: 0, lastSync: 0 });
    this.#outbox.clear();
    this.#access.clear();
    this.#pullFrom = Infinity;
    this.#cursor = 0;
  }

  /** True (and the read-only notice flashes) when demo mode refuses a write. */
  blockedInDemo() {
    if (this.demo) this.refusedAt = Date.now();
    return this.demo;
  }

  /** @param {Table} table @param {string} id */
  find(table, id) {
    return this[table].find((row) => row.id === id);
  }

  /** True while a local change to this row hasn't reached the server. Reads `pending` so callers stay reactive. @param {Table} table @param {string} id */
  isPending(table, id) {
    return this.pending > 0 && this.#outbox.has(`${table}:${id}`);
  }

  /** @param {Table} table @param {any} row */
  #upsertLocal(table, row) {
    const list = this[table];
    const index = list.findIndex((existing) => existing.id === row.id);
    if (index === -1) list.push(row);
    else list[index] = row;
  }

  /**
   * Saves a row locally and queues it for sync.
   * @param {Table} table
   * @param {any} row
   */
  #save(table, row) {
    // Demo mode is read-only: nothing changes, not even in memory. The row comes back unsaved so callers don't break.
    if (this.blockedInDemo()) return this.find(table, row.id) ?? row;
    const next = { ...plain(row), updated_at: Date.now() };
    if (MOVABLE.includes(table)) next[MOVED_FROM] ??= [];
    // A diagram's first edit since it synced notes what the server's copy looked like, and keeps that note until the
    // edit is saved: the server merges against it when an agent or another device changed the diagram meanwhile.
    if (table === 'diagrams' && !this.#outbox.has(`${table}:${next.id}`)) {
      const synced = this.find(table, next.id);
      next.base = synced ? diagramBase(synced) : undefined;
    }
    this.#upsertLocal(table, next);
    this.#db?.put(table, [next]);
    this.#outbox.set(`${table}:${next.id}`, ++this.#version);
    this.#persistOutbox();
    clearTimeout(this.#debounce);
    this.#debounce = setTimeout(() => this.sync(), SYNC_DEBOUNCE_MS);
    return next;
  }

  /**
   * Takes in rows the server made outside sync (a tape created by its upload), unless a local edit is waiting.
   * @param {Table} table @param {any[]} rows
   */
  adopt(table, rows) {
    const fresh = rows.filter((row) => !this.#outbox.has(`${table}:${row.id}`));
    for (const row of fresh) this.#upsertLocal(table, row);
    this.#db?.put(table, fresh);
  }

  /**
   * Makes a row. A new note goes on top of the queue (src/lib/order.js), wherever it is made: the composer, the "+"
   * button, Scribe, a shared link. That is decided here, so no caller can forget it.
   * @param {Table} table @param {Record<string, any>} [values]
   */
  create(table, values = {}) {
    const row = newRow(table, values);
    if (table === 'notes' && values.position === undefined) row.position = topPosition(this.notes.map((note) => (note.deleted_at ? null : note.position)));
    const saved = this.#save(table, row);
    if (table === 'notes') this.createdNote = saved.id;
    return saved;
  }

  /** @param {Table} table @param {string} id @param {Record<string, any>} patch */
  update(table, id, patch) {
    const current = this.find(table, id);
    if (!current) return null;
    // The first move notes where the row was. Places it only passes through on this device are never added: the server
    // has never had it there from here, so if it is there now, another device moved it (#push adds what it sends).
    // Stays on the row until it's saved: the server's copy, which replaces this one, doesn't have it.
    const moved = MOVABLE.includes(table) && 'project_id' in patch && patch.project_id !== current.project_id && !current[MOVED_FROM]?.length;
    return this.#save(table, { ...plain(current), ...patch, ...(moved && { [MOVED_FROM]: [current.project_id] }) });
  }

  /**
   * Saves what agent keys may do in a project or to a note (ACCESS_FIELDS), straight to the server: a limit that only
   * exists on this device would protect nothing. Needs a connection.
   * @param {'projects' | 'notes'} table @param {string} id @param {Record<string, any>} set
   * @returns {Promise<string>} what went wrong, or ''
   */
  async setAccess(table, id, set) {
    if (this.blockedInDemo()) return '';
    if (!navigator.onLine) return NEEDS_CONNECTION;
    const found = this.find(table, id);
    if (!found) return NOT_SYNCED;
    const row = plain(found);
    const userId = this.#userId;
    // Rows cached on the device before migration 20261224000000 don't have the fields yet.
    const was = Object.fromEntries(ACCESS_FIELDS[table].map((field) => [field, row[field] ?? MODELS[table][field].default]));
    const send = () => api(`/api/access/${table}/${id}`, { method: 'PATCH', body: { set, was } });
    let message = '';
    try {
      // Made on this device moments ago: the server hears about it first.
      const answer = await send().catch(async (error) => {
        if (error.status !== NOT_FOUND || !this.#outbox.has(`${table}:${id}`)) throw error;
        await this.#idle();
        if (this.#outbox.has(`${table}:${id}`)) await this.sync(true);
        return send();
      });
      if (userId === this.#userId) await this.#takeAccess(table, answer.access);
    } catch (error) {
      const failure = /** @type {any} */ (error);
      if (userId !== this.#userId) return '';
      if (failure.status === UNAUTHORIZED) this.onUnauthorized();
      if (failure.code === ACCESS_CHANGED) await this.#takeAccess(table, failure.data.access);
      const unconfirmed = failure instanceof TypeError || failure.status >= SERVER_ERROR;
      message = unconfirmed ? UNCONFIRMED : failure.status === NOT_FOUND ? NOT_SYNCED : failure.message;
      // It may have been saved: ask right away. Offline, the sync on reconnecting does.
      if (unconfirmed) this.sync(true);
    }
    return message;
  }

  /** Waits for the sync that's running, if any. */
  async #idle() {
    const deadline = Date.now() + PURGE_SYNC_WAIT_MS;
    while (this.syncing && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, SYNC_WAIT_POLL_MS));
  }

  /** Shows a row's access fields as the server just gave them, leaving local edits to the rest alone. @param {'projects' | 'notes'} table @param {Record<string, any>} access */
  async #takeAccess(table, access) {
    this.#access.set(`${table}:${access.id}`, { access, turn: ++this.#accessTurn });
    // This answer may itself be older than a sync that just came in: the next pull settles it.
    this.#pullFrom = Math.min(this.#pullFrom, access.updated_at - ACCESS_OVERLAP_MS);
    const current = this.find(table, access.id);
    if (!current) return;
    this.#upsertLocal(table, { ...plain(current), ...accessOf(table, access) });
    // Saved on the server either way; a device that couldn't store it hears it again on a later pull.
    await this.#db?.patch(table, access.id, accessOf(table, access)).catch(() => {});
  }

  /** A row from a sync request sent at `turn`. Access answered since then is newer than the row, so it goes on top. @param {Table} table @param {any} row @param {number} turn */
  #withAccess(table, row, turn) {
    const latest = this.#access.get(`${table}:${row.id}`);
    return latest && latest.turn > turn ? { ...row, ...accessOf(table, latest.access) } : row;
  }

  /** Tombstones a row; every device drops it on its next sync. @param {Table} table @param {string} id */
  remove(table, id) {
    const removed = this.update(table, id, { deleted_at: Date.now() });
    if (removed) this.sync();
    return removed;
  }

  /**
   * Deletes trashed rows for good on the server ("Delete forever", "Empty trash"), in batches the server accepts.
   * Needs a connection: purging removes attachment files, which only the server can do. Deletes still waiting in the
   * outbox are pushed first, since the server only purges rows it knows are deleted.
   * @param {Partial<Record<Table, string[]>>} rows
   */
  async purge(rows) {
    if (this.blockedInDemo()) return;
    const ids = Object.entries(rows).flatMap(([table, list]) => (list || []).map((id) => [table, id]));
    if (ids.some(([table, id]) => this.#outbox.has(`${table}:${id}`))) {
      const deadline = Date.now() + PURGE_SYNC_WAIT_MS;
      while (this.syncing && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, SYNC_WAIT_POLL_MS));
      if (this.syncing) throw new Error('Sync is taking too long. Try deleting forever again when it finishes.');
      await this.sync();
      while (this.syncing && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, SYNC_WAIT_POLL_MS));
      if (this.syncing || ids.some(([table, id]) => this.#outbox.has(`${table}:${id}`))) {
        throw new Error('The deletion has not synced yet. Try deleting forever again when sync is complete.');
      }
    }
    for (let start = 0; start < ids.length; start += MAX_SYNC_BATCH) {
      /** @type {Record<string, string[]>} */
      const body = {};
      for (const [table, id] of ids.slice(start, start + MAX_SYNC_BATCH)) (body[table] ||= []).push(id);
      const result = await api('/api/trash', { method: 'POST', body });
      for (const table of SYNCED) {
        const saved = result.saved[table] || [];
        for (const row of saved) this.#upsertLocal(table, row);
        await this.#db?.put(table, saved);
      }
    }
    this.sync();
  }

  #persistOutbox() {
    this.pending = this.#outbox.size;
    this.#db?.setMeta('outbox', [...this.#outbox.keys()]);
  }

  /**
   * Push the outbox, then pull changes. Safe to call often; overlapping calls coalesce.
   * @param {boolean} [full] always pull after the push (closing a note), even if a pull ran moments ago
   */
  async sync(full = false) {
    if (!this.#db) return;
    if (full) this.#fullPending = true;
    if (this.syncing) {
      this.#again = true;
      return;
    }
    if (!navigator.onLine) {
      this.online = false;
      return;
    }
    this.syncing = true;
    try {
      // First sync after opening: pull first, so the server confirms whose data this is before anything is pushed.
      if (!this.#verified) await this.#pull();
      if (!this.#verified) return;
      const pushed = await this.#push();
      // The push already returned the saved rows; other devices' changes can wait for the next poll.
      const full = this.#fullPending;
      this.#fullPending = false;
      if (full || !pushed || Date.now() - this.#lastPull > PULL_AFTER_PUSH_MS) await this.#pull();
      this.online = true;
      this.lastSync = Date.now();
      // A change the server refused and this device already settled is reported once, until the next sync.
      this.error = this.#refused;
      this.#refused = '';
      await this.#refreshPullRequests();
    } catch (error) {
      const failure = /** @type {any} */ (error);
      if (failure.status === UNAUTHORIZED) this.onUnauthorized();
      else if (failure instanceof TypeError) this.online = false;
      else this.error = failure.message;
    } finally {
      this.syncing = false;
      if (this.#again) {
        this.#again = false;
        this.sync();
      }
    }
  }

  /** Sends the outbox in batches. @returns {Promise<boolean>} whether anything was sent */
  async #push() {
    let sent = false;
    this.#renamed.clear();
    while (this.#outbox.size) {
      sent = true;
      const batch = [...this.#outbox].slice(0, MAX_SYNC_BATCH);
      /** @type {Record<string, any[]>} */
      const body = Object.fromEntries(SYNCED.map((table) => [table, /** @type {any[]} */ ([])]));
      /** The rows as sent, by outbox key. @type {Map<string, any>} */
      const sentRows = new Map();
      /** Moved rows that now list the project they are sent to, with the list as it was. @type {{ table: Table, id: string, from: any[] }[]} */
      const moving = [];
      for (const [key] of batch) {
        const [table, id] = key.split(':');
        const row = this.find(/** @type {Table} */ (table), id);
        if (!row) continue;
        sentRows.set(key, plain(row));
        body[table].push(sentRows.get(key));
        // If the answer is lost, the server may have it in either place: the next push may move it on from both.
        if (row[MOVED_FROM]?.length && !row[MOVED_FROM].includes(row.project_id)) {
          row[MOVED_FROM] = [...row[MOVED_FROM], row.project_id];
          const name = /** @type {Table} */ (table);
          moving.push({ table: name, id, from: sentRows.get(key)[MOVED_FROM] });
        }
      }
      await this.#storeOrigins(moving);
      const turn = this.#accessTurn;
      const result = await api('/api/sync', { method: 'POST', body }).catch(async (error) => {
        // Refused outright, so nothing went anywhere. Any other failure may have saved it.
        if (error.status < SERVER_ERROR) await this.#unsend(moving);
        throw error;
      });
      await this.#unsend(moving.filter(({ table, id }) => result.rejected.some((/** @type {any} */ refused) => refused.id === id && (!refused.table || refused.table === table))));
      const saved = [];
      let rejection = '';
      for (const table of SYNCED) {
        for (const answered of result.saved[table] || []) {
          const row = this.#withAccess(table, answered, turn);
          const key = `${table}:${row.id}`;
          const sentVersion = batch.find(([sent]) => sent === key)?.[1];
          // Edited again while this push was in flight? Keep the newer local copy queued. A diagram also takes in what
          // the server merged into the copy we sent, and starts its next merge from the saved row.
          if (this.#outbox.get(key) !== sentVersion) {
            const local = table === 'diagrams' ? this.find(table, row.id) : null;
            const sentRow = sentRows.get(key);
            const found = table === 'notes' ? this.find(table, row.id) : null;
            // Gone when the account was switched during the push.
            if (found && sentRow) {
              // The move that was sent is done; only one made since then is still this device's to send. It started from
              // the project that was sent, whatever the server answered: if that differs, another device's move stands.
              const current = plain(found);
              const moved = current.project_id !== sentRow.project_id;
              const kept = { ...current, ...accessOf(table, row), [MOVED_FROM]: moved ? [sentRow.project_id] : [], ...(!moved && { project_id: row.project_id }) };
              this.#upsertLocal(table, kept);
              this.#db?.put(table, [kept]);
            }
            if (local && sentRow && !row.deleted_at) {
              const current = plain(local);
              const movedFrom = current.project_id !== sentRow.project_id ? [sentRow.project_id] : [];
              const rebased = { ...mergeDiagram(row, current, diagramBase(sentRow)), base: diagramBase(row), [MOVED_FROM]: movedFrom };
              this.#upsertLocal(table, rebased);
              this.#db?.put(table, [rebased]);
            }
            continue;
          }
          this.#outbox.delete(key);
          this.#upsertLocal(table, row);
          saved.push([table, row]);
        }
      }
      for (const { id, table: refusedTable, error, current, code } of result.rejected) {
        for (const [key, version] of batch) {
          const [table, sentId] = key.split(':');
          if (sentId !== id || (refusedTable && refusedTable !== table) || this.#outbox.get(key) !== version) continue;
          if (refusedTable === 'projects') {
            this.#outbox.delete(key);
            await this.#settleProject(id, current, code);
          } else if (refusedTable === 'diagrams') {
            // A refused diagram must not block every later sync. Take the server's copy; one the server never had
            // (refused at the cap) is dropped here. The message shows once, without failing the push.
            this.#outbox.delete(key);
            const settled = current ?? { ...plain(this.find('diagrams', id)), deleted_at: Date.now() };
            this.#upsertLocal('diagrams', settled);
            await this.#db?.put('diagrams', [settled]);
            this.#refused = `A design change was not saved: ${error}`;
          } else if (refusedTable === 'tapes') {
            // Tapes only exist once uploaded, so a refused one is settled to the server's copy, or dropped.
            this.#outbox.delete(key);
            if (current) this.adopt('tapes', [current]);
            else this.tapes = this.tapes.filter((tape) => tape.id !== id);
          } else {
            rejection = `A change was rejected: ${error}`;
          }
        }
      }
      // Unacknowledged writes must remain pending. Dropping them lets the next pull restore stale server data.
      for (const [key, version] of batch) if (this.#outbox.get(key) === version) rejection ||= 'The server did not save a pending change. Retry sync.';
      for (const table of SYNCED) await this.#db?.put(table, saved.filter(([name]) => name === table).map(([, row]) => row));
      this.#persistOutbox();
      if (rejection) throw new Error(rejection);
    }
    return sent;
  }

  /** Takes back the project a refused push noted on these rows (MOVED_FROM). @param {{ table: Table, id: string, from: any[] }[]} moving */
  #unsend(moving) {
    for (const { table, id, from } of moving) {
      const row = this.find(table, id);
      if (row) row[MOVED_FROM] = from;
    }
    return this.#storeOrigins(moving);
  }

  /**
   * Stores where these rows were moved from (MOVED_FROM), leaving the rest of the stored rows alone.
   * A failing device storage doesn't stop the sync: the copy in memory is right, and a stored one without the last
   * project only makes the server keep its own.
   * @param {{ table: Table, id: string }[]} rows
   */
  #storeOrigins(rows) {
    return Promise.all(rows.map(({ table, id }) => {
      const row = this.find(table, id);
      return row && this.#db?.patch(table, id, { [MOVED_FROM]: plain(row)[MOVED_FROM] }).catch(() => {});
    }));
  }

  /**
   * The server refused a project. With its copy (a refused rename, or another field it couldn't take), show that: a
   * refused rename keeps every other edit, which the server saved. Without one, and only because the name was taken
   * (a project created here, never saved), keep it and its notes under a free name, "Café (2)", which syncs on the
   * next pass of this push. Each project is renamed at most once per push, so a clash can never loop.
   * @param {string} id @param {any} current @param {string} [code]
   */
  async #settleProject(id, current, code) {
    if (current) {
      this.#upsertLocal('projects', current);
      await this.#db?.put('projects', [current]);
      return;
    }
    const project = this.find('projects', id);
    if (code !== NAME_TAKEN || !project || this.#renamed.has(id)) return;
    this.#renamed.add(id);
    const taken = new Set(this.projects.filter((other) => other.id !== id && !other.deleted_at).map((other) => projectKey(other.name)));
    const base = project.name.replace(COPY_SUFFIX, '');
    let copy = FIRST_COPY;
    while (taken.has(projectKey(`${base} (${copy})`))) copy++;
    const suffix = ` (${copy})`;
    const name = base.slice(0, MAX_NAME - suffix.length).trimEnd() + suffix;
    this.update('projects', id, { name });
    this.error = `"${project.name}" already existed, so this device's copy is now "${name}".`;
  }
  async #pull() {
    let more = true;
    while (more) {
      const turn = this.#accessTurn;
      this.#cursor = Math.max(0, Math.min(this.#cursor, this.#pullFrom));
      this.#pullFrom = Infinity;
      const result = await api(`/api/sync?since=${this.#cursor}`);
      if (result.user_id && result.user_id !== this.#userId) {
        this.onOtherUser();
        return;
      }
      this.#verified = true;
      for (const table of SYNCED) {
        const incoming = (result[table] || []).filter((/** @type {any} */ row) => !this.#outbox.has(`${table}:${row.id}`))
          .map((/** @type {any} */ row) => this.#withAccess(table, row, turn));
        for (const row of incoming) this.#upsertLocal(table, row);
        await this.#db?.put(table, incoming);
      }
      const known = new Set(this.events.map((event) => event.id));
      const fresh = result.events.filter((/** @type {any} */ event) => !known.has(event.id));
      if (fresh.length) {
        this.events.push(...fresh);
        await this.#db?.put('events', fresh);
      }
      this.#mergeAttachments(result.attachments || []);
      await this.#db?.put('attachments', result.attachments || []);
      this.#cursor = result.cursor;
      more = result.more;
    }
    await this.#db?.setMeta('cursor', this.#cursor);
    // Only a pull that finished counts as fresh; a failed one (offline, error) lets the next tick or focus retry.
    this.#lastPull = Date.now();
  }

  /** Asks the server to re-check open PRs on GitHub, so merges show up even without the webhook. */
  async #refreshPullRequests() {
    if (Date.now() - this.#lastPrRefresh < PR_REFRESH_MS) return;
    const hasOpen = this.notes.some((note) => !note.deleted_at && note.pull_requests?.some((/** @type {any} */ pr) => pr.state === 'open'));
    if (!hasOpen) return;
    this.#lastPrRefresh = Date.now();
    const { updated } = await api('/api/prs/refresh', { method: 'POST' });
    if (updated) await this.#pull();
  }

  /** @param {any[]} rows */
  #mergeAttachments(rows) {
    for (const row of rows) {
      const index = this.attachments.findIndex((existing) => existing.id === row.id);
      if (index === -1) this.attachments.push(row);
      else this.attachments[index] = row;
    }
  }

  /** Live attachments on a note, oldest first. @param {string} noteId */
  attachmentsFor(noteId) {
    return this.attachments.filter((file) => file.note_id === noteId && !file.deleted_at).sort((a, b) => a.created_at - b.created_at);
  }

  /**
   * Uploads files to a note. The note must exist on the server first, so unsynced notes are pushed before uploading.
   * Uploads need a connection; they are not queued offline.
   * @param {string} noteId
   * @param {File[]} files
   */
  async upload(noteId, files) {
    if (this.blockedInDemo()) return;
    if (this.#outbox.has(`notes:${noteId}`)) await this.sync();
    await Promise.all(files.map(async (file) => {
      const entry = { id: crypto.randomUUID(), noteId, name: file.name, progress: 0, error: '' };
      this.uploads.push(entry);
      const live = () => this.uploads.find((upload) => upload.id === entry.id);
      try {
        // Shrink images to fit, and refuse what can't fit, before anything is sent (src/lib/compress.js).
        const ready = await prepareForUpload(file);
        const { attachment } = await uploadFile(`/api/notes/${noteId}/attachments`, ready, (fraction) => { const upload = live(); if (upload) upload.progress = fraction; });
        this.#mergeAttachments([attachment]);
        await this.#db?.put('attachments', [attachment]);
        this.uploads = this.uploads.filter((upload) => upload.id !== entry.id);
        this.sync();
      } catch (error) {
        const upload = live();
        if (upload) upload.error = /** @type {Error} */ (error).message;
      }
    }));
  }

  /** @param {string} uploadId */
  dismissUpload(uploadId) {
    this.uploads = this.uploads.filter((upload) => upload.id !== uploadId);
  }

  /** Deletes an attachment everywhere (needs a connection). @param {string} id */
  async deleteAttachment(id) {
    if (this.blockedInDemo()) return;
    await api(`/api/attachments/${id}`, { method: 'DELETE' });
    const row = this.attachments.find((file) => file.id === id);
    if (row) row.deleted_at = Date.now();
    if (row) await this.#db?.put('attachments', [row]);
    this.sync();
  }

  /** Timeline for one note, oldest first. @param {string} noteId */
  eventsFor(noteId) {
    return this.events.filter((event) => event.note_id === noteId).sort((a, b) => a.created_at - b.created_at);
  }
}

export const store = new Store();
