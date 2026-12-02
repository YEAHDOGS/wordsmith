// A small stand-in for Cloudflare D1 over Node's built-in SQLite, for tests that call the Worker's routes directly.
// It runs every migration in api/migrations in order, so the schema is the real one and is never repeated here.
// Covers what Wordsmith uses: prepare().bind().first() / all() / run(), and batch() as one transaction.
import { DatabaseSync } from 'node:sqlite';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const MIGRATIONS = fileURLToPath(new URL('../api/migrations/', import.meta.url));

/** D1 turns booleans into 1 and 0 and refuses undefined; SQLite in Node refuses both. @param {any[]} values */
function toSqlite(values) {
  return values.map((value) => {
    if (value === undefined) throw new Error('D1_TYPE_ERROR: undefined cannot be bound');
    if (typeof value === 'boolean') return value ? 1 : 0;
    return value;
  });
}

/** @param {DatabaseSync} db @param {string} sql @param {any[]} values */
function statement(db, sql, values = []) {
  return {
    sql,
    values,
    /** @param {...any} next */
    bind(...next) {
      return statement(db, sql, next);
    },
    /** @param {string} [column] */
    async first(column) {
      const row = /** @type {Record<string, any> | undefined} */ (db.prepare(sql).get(...toSqlite(values)));
      if (!row) return null;
      return column ? (row[column] ?? null) : { ...row };
    },
    async all() {
      const results = db.prepare(sql).all(...toSqlite(values)).map((row) => ({ ...row }));
      return { results, success: true, meta: {} };
    },
    async run() {
      return this.runNow();
    },
    /** run() without the wait, so a batch holds its transaction with nothing else in between. */
    runNow() {
      const prepared = db.prepare(sql);
      // A statement that returns rows (a SELECT in a batch, or RETURNING) is read with all(): D1 answers with them.
      if (prepared.columns().length) {
        const results = prepared.all(...toSqlite(values)).map((row) => ({ ...row }));
        return { results, success: true, meta: { changes: results.length } };
      }
      const info = prepared.run(...toSqlite(values));
      return { results: [], success: true, meta: { changes: Number(info.changes), last_row_id: Number(info.lastInsertRowid) } };
    },
  };
}

/** A fresh in-memory database with every migration applied. */
export function fakeD1() {
  const db = new DatabaseSync(':memory:');
  for (const file of readdirSync(MIGRATIONS).filter((name) => name.endsWith('.sql')).sort()) {
    db.exec(readFileSync(MIGRATIONS + file, 'utf8'));
  }
  return {
    /** @param {string} sql */
    prepare(sql) {
      return statement(db, sql);
    },
    /** @param {ReturnType<typeof statement>[]} statements */
    async batch(statements) {
      db.exec('BEGIN');
      try {
        const out = [];
        for (const one of statements) out.push(one.runNow());
        db.exec('COMMIT');
        return out;
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    },
    /** For test setup: the raw database. */
    raw: db,
  };
}
