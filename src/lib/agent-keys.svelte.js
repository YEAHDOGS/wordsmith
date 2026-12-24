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
  /** Changes on their way to the server, by "key id:field": how many, and the last value it confirmed. @type {Map<string, { waiting: number, confirmed: any }>} */
  #changes = new Map();
  /** Changes go out one at a time, so the last switch flipped is the one that stays. @type {Promise<void>} */
  #queue = Promise.resolve();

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
    const account = this.#account;
    try {
      const { token, secret } = await api('/api/tokens', { method: 'POST', body: values });
      if (account !== this.#account) return '';
      this.list = [token, ...this.list];
      return String(secret);
    } catch (failure) {
      if (account === this.#account) this.error = /** @type {Error} */ (failure).message;
      return '';
    }
  }

  /** Changes a key's color or permissions at once, and puts them back if the server refuses. @param {any} key @param {Record<string, any>} patch */
  update(key, patch) {
    this.error = '';
    for (const field of Object.keys(patch)) {
      const change = this.#changes.get(`${key.id}:${field}`) ?? { waiting: 0, confirmed: key[field] };
      this.#changes.set(`${key.id}:${field}`, { ...change, waiting: change.waiting + 1 });
    }
    Object.assign(key, patch);
    const account = this.#account;
    this.#queue = this.#queue.then(() => (account === this.#account ? this.#send(key.id, patch, account) : undefined));
  }

  /** Sends one change; the last one waiting on a field settles what is shown. @param {string} id @param {Record<string, any>} patch @param {number} account */
  async #send(id, patch, account) {
    let refusal = '';
    try {
      await api(`/api/tokens/${id}`, { method: 'PATCH', body: patch });
    } catch (failure) {
      refusal = /** @type {Error} */ (failure).message;
    }
    if (account !== this.#account) return;
    if (refusal) {
      // The answer may have been lost after the server saved it, so what is shown must come from the server again.
      this.#at = 0;
      await this.load();
      if (account !== this.#account) return;
      this.error = refusal;
    }
    const shown = this.list.find((key) => key.id === id);
    for (const [field, value] of Object.entries(patch)) {
      const change = this.#changes.get(`${id}:${field}`);
      if (!change) continue;
      // After a refusal: the fresh list's value, or the last confirmed one if it couldn't be fetched.
      change.confirmed = !refusal ? value : this.#at ? shown?.[field] : change.confirmed;
      change.waiting--;
      if (change.waiting) continue;
      this.#changes.delete(`${id}:${field}`);
      if (shown) shown[field] = change.confirmed;
    }
  }

  /** Stops a key working. It stays listed if the server couldn't be told. @param {string} id */
  async revoke(id) {
    this.error = '';
    const account = this.#account;
    try {
      await api(`/api/tokens/${id}`, { method: 'DELETE' });
      this.list = this.list.filter((key) => key.id !== id);
    } catch (failure) {
      if (account === this.#account) this.error = /** @type {Error} */ (failure).message;
    }
  }

  /** Signed out or switched account (App.svelte): the next one must not see these. */
  clear() {
    Object.assign(this, { list: [], error: '', loaded: false });
    this.#at = 0;
    this.#changes.clear();
    this.#account++;
  }
}

export const agentKeys = new AgentKeys();
