<script>
  // A heavy list (the note grid, a feature board) mounts only once its page has slid in. Drawing a few hundred cards
  // blocks the browser for a moment; done in the same frame as the click, the tap seemed to do nothing until it was
  // over. Now the page moves at once and a spinner holds the space; the cards then fill in with their own entrance.
  import { onMount } from 'svelte';
  import { fade } from 'svelte/transition';
  import LoaderCircle from '@lucide/svelte/icons/loader-circle';
  import { PAGE_SETTLE_MS } from './page-carousel.js';

  /** @type {{ children: import('svelte').Snippet, label?: string }} */
  let { children, label = 'Loading' } = $props();

  // The spinner fades in, so a short list (mounted right after the slide) never flashes one.
  const SPINNER_IN = { duration: 200, delay: 120 };

  let ready = $state(false);

  onMount(() => {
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
