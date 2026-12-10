<script>
  // A heavy list (the note grid, a feature board) mounts only once its page has slid in. Drawing a few hundred cards
  // blocks the browser for a moment; done in the same frame as the click, the tap seemed to do nothing until it was
  // over. Now a big list's page moves at once and a spinner holds the space; the cards then fill in with their own
  // entrance. Short lists draw at once, as before: they're quick, and a spinner there would only be a flash.
  import { onMount } from 'svelte';
  import { fade } from 'svelte/transition';
  import LoaderCircle from '@lucide/svelte/icons/loader-circle';
  import { PAGE_SETTLE_MS } from './page-carousel.js';

  /** @type {{ children: import('svelte').Snippet, count: number, label?: string }} count: how many cards the list will draw */
  let { children, count, label = 'Loading' } = $props();

  // Below this many cards a list draws in the click's frame without a noticeable stall.
  const DEFER_MIN_ITEMS = 60;
  const SPINNER_IN = { duration: 150 };

  // Decided once, at mount: a list that grows while open never swaps back to the spinner.
  let ready = $state(count < DEFER_MIN_ITEMS);

  onMount(() => {
    if (ready) return;
    let timer = 0;
    // The first frame paints the new page and starts its slide; the wait lets the slide finish before the work starts.
    const frame = requestAnimationFrame(() => {
      timer = window.setTimeout(() => (ready = true), PAGE_SETTLE_MS);
    });
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(timer);
    };
  });
</script>

{#if ready}
  {@render children()}
{:else}
  <div class="flex h-full min-h-40 items-center justify-center" role="status" aria-label={label}>
    <span class="flex text-accent" in:fade={SPINNER_IN}><LoaderCircle class="size-8 animate-spin tv:size-14" /></span>
  </div>
{/if}
