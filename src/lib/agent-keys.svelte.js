// The owner's agent API keys, shared by Settings (which manages them) and the note editor (which picks among them).
// Kept for a few minutes, so opening either isn't a request every time.
import { api, demoMode } from './api.js';

const FRESH_MS = 300_000;

class AgentKeys {
  /** @type {any[]} */ list = $state([]);
  error = $state('');
  /** True once the list has come from the server, so "no keys" is only said when it's true. */
  loaded = $state(false);
  #at = 0;
  /** Counts sign-outs, so a list asked for by the last account never lands in the next one's. */
  #account = 0;
  /** Counts changes, so a list asked for before one of them is never shown after it. */
  #revision = 0;
  /** True until every change made so far has its answer. */
  saving = $state(false);
  #unsaved = 0;
  /** Where the clicks still being saved leave each switch, by key and column. @type {Map<string, boolean>} */
  #wanted = new Map();
  /** Changes go out one at a time, so the last switch flipped is the one that stays. @type {Promise<any>} */
  #queue = Promise.resolve();

  async load() {
    // The demo has no account, so there is nothing to fetch.
    if (demoMode.get()) {
      this.loaded = true;
      return;
    }
    // An error left by an earlier change says nothing about the list.
    this.error = '';
    if (Date.now() - this.#at < FRESH_MS) return;
    const account = this.#account;
    try {
      let revision;
      let tokens;
      do {
        revision = this.#revision;
        ({ tokens } = await api('/api/tokens'));
        if (account !== this.#account) return;
      } while (revision !== this.#revision);
      this.list = tokens;
      this.#at = Date.now();
      this.loaded = true;
    } catch (failure) {
      if (account === this.#account) this.error = /** @type {Error} */ (failure).message;
    }
  }

  /**
   * Runs a change after the ones before it and shows it once the server has it. After a failure the list is fetched again: the
   * answer may have been lost after the server saved the change.
   * @template T @param {() => Promise<T>} send @param {(answer: T) => void} show @returns {Promise<T | null>} null when it failed
   */
  #change(send, show) {
    const account = this.#account;
    this.#unsaved++;
    this.saving = true;
    const done = this.#queue.then(() => (account === this.#account ? this.#run(send, show, account) : null));
    this.#queue = done;
    return done;
  }

  /** @template T @param {() => Promise<T>} send @param {(answer: T) => void} show @param {number} account @returns {Promise<T | null>} */
  async #run(send, show, account) {
    this.error = '';
    this.#revision++;
    try {
      const answer = await send();
      if (account !== this.#account) return null;
      this.#revision++;
      show(answer);
      return answer;
    } catch (failure) {
      if (account !== this.#account) return null;
      this.#revision++;
      this.#at = 0;
      await this.load();
      if (account === this.#account) this.error = /** @type {Error} */ (failure).message;
      return null;
    } finally {
      if (account === this.#account) {
        this.saving = --this.#unsaved > 0;
        if (!this.saving) this.#wanted.clear();
      }
    }
  }

  /** Makes a key and returns its secret, which is never shown again ('' when refused). @param {Record<string, any>} values name and can_* */
  async create(values) {
    const made = await this.#change(() => api('/api/tokens', { method: 'POST', body: values }), ({ token }) => (this.list = [token, ...this.list.filter((key) => key.id !== token.id)]));
    return made ? String(made.secret) : '';
  }

  /** Changes a key's color or permissions. @param {string} id @param {Record<string, any>} patch */
  async update(id, patch) {
    await this.#change(() => api(`/api/tokens/${id}`, { method: 'PATCH', body: patch }), () => Object.assign(this.list.find((key) => key.id === id) ?? {}, patch));
  }

  /** Flips one can_* column. A second click before the first is saved undoes it. @param {string} id @param {string} column */
  toggle(id, column) {
    const click = `${id}:${column}`;
    const on = !(this.#wanted.get(click) ?? this.list.find((key) => key.id === id)?.[column]);
    this.#wanted.set(click, on);
    return this.update(id, { [column]: on });
  }

  /** Stops a key working. It stays listed if the server couldn't be told. @param {string} id */
  async revoke(id) {
    await this.#change(() => api(`/api/tokens/${id}`, { method: 'DELETE' }), () => (this.list = this.list.filter((key) => key.id !== id)));
  }

  /** Signed out or switched account (App.svelte): the next one must not see these. */
  clear() {
    Object.assign(this, { list: [], error: '', loaded: false, saving: false });
    this.#at = 0;
    this.#unsaved = 0;
    this.#wanted.clear();
    this.#account++;
  }
}

export const agentKeys = new AgentKeys();
