// How the sidebar lists projects, on this device: by recent activity (a project jumps to the top whenever it or one of
// its notes changes), in the owner's own dragged order, or A-Z. Settings → Appearance picks the mode; the sidebar's
// reorganize button switches to the custom order and lets the rows be dragged. The page carousel and Needs you follow
// the same order (src/lib/nav-order.js).

const MODE_KEY = 'ws_project_order';
const CUSTOM_KEY = 'ws_project_custom_order';
export const PROJECT_ORDERS = /** @type {const} */ (['recent', 'custom', 'name']);
const DEFAULT_MODE = 'recent';

// Storage can throw (blocked by the browser): the order then lives in memory for this visit.
/** @param {string} key */
function load(key) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

/** @param {string} key @param {string} value */
function save(key, value) {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Kept in memory only.
  }
}

/** @param {string} key @param {any} fallback */
function readJson(key, fallback) {
  try {
    return JSON.parse(load(key) || 'null') ?? fallback;
  } catch {
    return fallback;
  }
}

const byName = (/** @type {any} */ a, /** @type {any} */ b) => a.name.localeCompare(b.name);

class ProjectOrder {
  /** @type {'recent' | 'custom' | 'name'} */
  mode = $state(/** @type {any} */ ((() => {
    const saved = load(MODE_KEY);
    return PROJECT_ORDERS.includes(/** @type {any} */ (saved)) ? saved : DEFAULT_MODE;
  })()));
  /** Project ids in the owner's order; projects not in it follow, A-Z. @type {string[]} */
  custom = $state(/** @type {string[]} */ ((() => {
    const saved = readJson(CUSTOM_KEY, []);
    return Array.isArray(saved) ? saved.filter((id) => typeof id === 'string') : [];
  })()));

  /** @param {'recent' | 'custom' | 'name'} mode */
  setMode(mode) {
    if (!PROJECT_ORDERS.includes(mode)) return;
    this.mode = mode;
    save(MODE_KEY, mode);
  }

  /** Switches to a custom order; keep = false holds it in memory only (a drag in progress saves once, when it ends). @param {string[]} ids @param {boolean} [keep] */
  setCustom(ids, keep = true) {
    this.custom = ids;
    this.mode = 'custom';
    if (keep) this.keep();
  }

  /** Writes the custom order and mode to this device's storage. */
  keep() {
    save(CUSTOM_KEY, JSON.stringify(this.custom));
    save(MODE_KEY, this.mode);
  }

  /**
   * Live projects in the chosen order.
   * @param {any[]} projects
   * @param {any[]} notes
   */
  sort(projects, notes) {
    const live = projects.filter((project) => !project.deleted_at);
    if (this.mode === 'name') return live.sort(byName);
    if (this.mode === 'custom') {
      const rank = new Map(this.custom.map((id, index) => [id, index]));
      const end = rank.size;
      return live.sort((a, b) => (rank.get(a.id) ?? end) - (rank.get(b.id) ?? end) || byName(a, b));
    }
    /** @type {Map<string, number>} */
    const latest = new Map(live.map((project) => [project.id, project.updated_at || 0]));
    // Live notes only: trashing a note stamps updated_at, and that isn't work on the project (as in projects-board.js).
    for (const note of notes) {
      if (note.deleted_at) continue;
      const seen = latest.get(note.project_id);
      if (seen !== undefined && note.updated_at > seen) latest.set(note.project_id, note.updated_at);
    }
    return live.sort((a, b) => (latest.get(b.id) ?? 0) - (latest.get(a.id) ?? 0) || byName(a, b));
  }
}

export const projectOrder = new ProjectOrder();
