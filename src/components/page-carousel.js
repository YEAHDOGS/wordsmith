// Project pages in the Shell sit side by side like a carousel: moving between projects slides the boards horizontally.
// The old and new page move together as one strip, crossing at most MAX_BOARDS board widths. Other route changes keep
// the original vertical entrance and fade-out.
// Transform and opacity only; both pages are absolutely positioned in a clipped box, so nothing shifts or scrolls.
import { fade, fly } from 'svelte/transition';
import { cubicIn, quintOut } from 'svelte/easing';
import { navOrder } from '../lib/nav-order.js';

const CAROUSEL_MS = 220;
const MAX_BOARDS = 2;
const PAGE_IN = { y: 10, duration: 260, delay: 60, easing: quintOut };
const PAGE_OUT = { duration: 120, easing: cubicIn };
const REDUCED_FADE_MS = 120;
const REDUCED_MOTION = matchMedia('(prefers-reduced-motion: reduce)');

/** The current move: how many board widths the strip travels, signed (+ = down the list). 0 = not a carousel move. */
const move = { boards: 0 };
let shown = '';
/** When the current page's entrance ends (performance.now() time). */
let settlesAt = 0;

/** How long until the page on screen has finished coming in: 0 for a change inside a page, like a project's tabs. */
export const untilPageSettles = () => Math.max(0, settlesAt - performance.now());

/**
 * Records a page change before the DOM swaps pages; call from `$effect.pre` with the new page key.
 * @param {string} key `notes`, `project/<id>`, `settings`...
 * @param {{ projects: any[], labels: any[], notes: any[] }} store
 */
export function pageChange(key, store) {
  move.boards = boardsBetween(key, store);
  // The entrance pageIn will play: heavy lists (DeferredList.svelte) wait for it, so it never stutters.
  const entrance = REDUCED_MOTION.matches ? REDUCED_FADE_MS : move.boards ? CAROUSEL_MS : PAGE_IN.delay + PAGE_IN.duration;
  settlesAt = performance.now() + entrance;
}

/** Signed board widths from the page shown to `key`; 0 unless both are projects. @param {string} key @param {{ projects: any[], labels: any[], notes: any[] }} store */
function boardsBetween(key, store) {
  const order = navOrder(store);
  const from = order.indexOf(shown);
  const to = order.indexOf(key);
  shown = key;
  const fromProject = from >= 0 && order[from].startsWith('project/');
  const toProject = to >= 0 && order[to].startsWith('project/');
  if (!fromProject || !toProject || from === to) return 0;
  return Math.sign(to - from) * Math.min(MAX_BOARDS, Math.abs(to - from));
}

/**
 * A page's offset in board widths times `u`: Svelte hands both pages `u` = 1 - t, which goes 1 -> 0 (past 0 while
 * overshooting) on the way in and 0 -> 1 (past 1) on the way out, so the two pages keep the same gap the whole way.
 * @param {number} boards
 */
const slide = (boards) => ({
  duration: CAROUSEL_MS,
  easing: quintOut,
  css: (/** @type {number} */ _t, /** @type {number} */ u) => `transform: translateX(${(boards * u * 100).toFixed(3)}%)`,
});

/** The incoming page. @param {Element} node */
export function pageIn(node) {
  // Reduced motion: every page fades in, as motion.css promises ("instant fades"), not only the carousel ones.
  if (REDUCED_MOTION.matches) return fade(node, { duration: REDUCED_FADE_MS });
  if (!move.boards) return fly(node, PAGE_IN);
  return slide(move.boards);
}

/** The outgoing page: moves with the incoming one, so the pair travel as one strip. @param {Element} node */
export function pageOut(node) {
  if (!move.boards) return fade(node, PAGE_OUT);
  if (REDUCED_MOTION.matches) return fade(node, { duration: REDUCED_FADE_MS });
  return slide(-move.boards);
}
