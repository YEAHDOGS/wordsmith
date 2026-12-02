// Svelte action: a textarea that grows to fit its text, so a one-line field (a note's title, its status) wraps onto
// more lines on a narrow screen instead of hiding the rest of the line or widening the page. It re-measures on
// typing, when the bound value changes, and when its width changes (rotation, window resize).

/** @param {HTMLTextAreaElement} node */
function fit(node) {
  node.style.height = 'auto';
  node.style.height = `${node.scrollHeight}px`;
}

/**
 * @param {HTMLTextAreaElement} node
 * @param {unknown} [value] the bound value: passing it re-measures when it changes from outside (a sync, an undo)
 */
export function autosize(node, value) {
  let width = 0;
  let frame;
  const scheduleFit = () => {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => fit(node));
  };
  const observer = new ResizeObserver(([entry]) => {
    if (entry.contentRect.width === width) return;
    width = entry.contentRect.width;
    scheduleFit();
  });
  const oninput = scheduleFit;
  node.addEventListener('input', oninput);
  observer.observe(node);
  scheduleFit();
  return {
    update: scheduleFit,
    destroy() {
      observer.disconnect();
      node.removeEventListener('input', oninput);
      cancelAnimationFrame(frame);
    },
  };
}

/**
 * A one-line field's text with each line break (and the spaces around it) made a single space, for pasted text.
 * Each run of spaces is found once and checked for a break, so a long run takes linear time (security gate 7: the
 * old single pattern retried from every space and took a quarter second on 20,000 tabs).
 * @param {string} text
 */
export function oneLine(text) {
  return text.replace(/\s+/g, (run) => (/[\r\n]/.test(run) ? ' ' : run));
}
