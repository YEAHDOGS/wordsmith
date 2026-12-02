// The project dial (ProjectDial.svelte): which row a finger or a key lands on, and where each row sits on the half wheel.
// Plain functions, so node --test can check them.

/**
 * The row a slide lands on: the row it started on plus one row per `rowPx` of travel, kept inside the list.
 * @param {number} from the row the slide started on
 * @param {number} dy pixels moved, down is positive
 * @param {number} rowPx
 * @param {number} count rows in the list
 */
export function slideTo(from, dy, rowPx, count) {
  if (count <= 0) return 0;
  const moved = Math.round(dy / Math.max(1, rowPx));
  return Math.min(count - 1, Math.max(0, from + moved));
}

/** Key -> rows the choice moves; Home and End jump to the ends. */
const KEY_STEPS = { ArrowDown: 1, ArrowUp: -1, PageDown: 4, PageUp: -4 };

/**
 * The row a key moves the choice to, or null for a key the dial does not use.
 * @param {string} key
 * @param {number} at
 * @param {number} count
 */
export function keyTo(key, at, count) {
  if (count <= 0) return null;
  if (key === 'Home') return 0;
  if (key === 'End') return count - 1;
  const step = KEY_STEPS[/** @type {keyof typeof KEY_STEPS} */ (key)];
  if (!step) return null;
  return Math.min(count - 1, Math.max(0, at + step));
}

/**
 * Where a row sits on the half wheel, `offset` rows from the chosen one: rows further away curve back to the left
 * edge, shrink and fade, like the rim of a wheel seen side on. Null when the row is past the visible rim.
 * @param {number} offset rows from the chosen one (negative above)
 * @param {number} visible how many rows show on each side of the chosen one
 * @returns {{ y: number, x: number, scale: number, opacity: number } | null} y in rows, x as a share of the wheel's width
 */
export function rimPlace(offset, visible) {
  if (Math.abs(offset) > visible) return null;
  // The rim spans a little under half a turn, so the last visible row is almost edge on
  const angle = (offset / (visible + 1)) * (Math.PI / 2);
  return {
    y: Math.sin(angle) * (visible + 1) * 0.92,
    x: 1 - Math.cos(angle),
    scale: 0.7 + 0.3 * Math.cos(angle),
    opacity: offset === 0 ? 1 : 0.25 + 0.6 * Math.cos(angle),
  };
}
