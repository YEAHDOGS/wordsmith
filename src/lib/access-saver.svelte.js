// Saves changes to what agents may do from one screen (ProjectAccess, NoteAccess), one after the other. Each is worked out
// from what the one before it left, so quick clicks all count. When one fails the rest are dropped: they were made
// looking at something that wasn't true.
import { store } from './store.svelte.js';

export class AccessSaver {
  saving = $state(false);
  error = $state('');
  /** @type {{ id: string, change: (row: any) => Record<string, any> }[]} */
  #waiting = [];
  /** @type {'projects' | 'notes'} */
  #table;

  /** @param {'projects' | 'notes'} table */
  constructor(table) {
    this.#table = table;
  }

  /** @param {string} id @param {(row: any) => Record<string, any>} change the fields to set, given the row as it is by then */
  async save(id, change) {
    this.#waiting.push({ id, change });
    if (this.saving) return;
    this.saving = true;
    let message = '';
    try {
      while (this.#waiting.length && !message) {
        const next = /** @type {{ id: string, change: (row: any) => Record<string, any> }} */ (this.#waiting.shift());
        const row = store.find(this.#table, next.id);
        if (row) message = await store.setAccess(this.#table, next.id, next.change(row));
      }
    } catch (failure) {
      message = /** @type {Error} */ (failure).message;
    } finally {
      this.#waiting = [];
      this.error = message;
      this.saving = false;
    }
  }
}
