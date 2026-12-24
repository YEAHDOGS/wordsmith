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

  async load() {
    // The demo has no account, so there is nothing to fetch.
    if (demoMode.get()) return;
    // An error left by an earlier change says nothing about the list.
    this.error = '';
    if (Date.now() - this.#at < FRESH_MS) return;
    const account = this.#account;
    try {
      const { tokens } = await api('/api/tokens');
      if (account !== this.#account) return;
      this.list = tokens;
      this.#at = Date.now();
      this.loaded = true;
    } catch (failure) {
      if (account === this.#account) this.error = /** @type {Error} */ (failure).message;
    }
  }

  /** Makes a key and returns its secret, which is never shown again ('' when refused). @param {Record<string, any>} values name and can_* */
  async create(values) {
    this.error = '';
    try {
      const { token, secret } = await api('/api/tokens', { method: 'POST', body: values });
      this.list = [token, ...this.list];
      return String(secret);
    } catch (failure) {
      this.error = /** @type {Error} */ (failure).message;
      return '';
    }
  }

  /** Changes a key's color or permissions at once, and puts them back if the server refuses. @param {any} key @param {Record<string, any>} patch */
  async update(key, patch) {
    this.error = '';
    const before = Object.fromEntries(Object.keys(patch).map((field) => [field, key[field]]));
    Object.assign(key, patch);
    try {
      await api(`/api/tokens/${key.id}`, { method: 'PATCH', body: patch });
    } catch (failure) {
      Object.assign(key, before);
      this.error = /** @type {Error} */ (failure).message;
    }
  }

  /** Stops a key working. It stays listed if the server couldn't be told. @param {string} id */
  async revoke(id) {
    this.error = '';
    try {
      await api(`/api/tokens/${id}`, { method: 'DELETE' });
      this.list = this.list.filter((key) => key.id !== id);
    } catch (failure) {
      this.error = /** @type {Error} */ (failure).message;
    }
  }

  /** Signed out or switched account (App.svelte): the next one must not see these. */
  clear() {
    Object.assign(this, { list: [], error: '', loaded: false });
    this.#at = 0;
    this.#account++;
  }
}

export const agentKeys = new AgentKeys();
