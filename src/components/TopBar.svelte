<script>
  // Title (with a settings gear on board pages) and search in one compact row. Search filters the current view on-device (no requests). On phones search
  // is an icon that expands over the row, so the header stays one slim line. Sync lives in the sidebar; the menu
  // button carries a yellow dot when sync has a problem, because the sidebar is a hidden drawer on phones.
  // During the free trial a small pill at the end counts down to its end, to the second, and links to the DOGS
  // memberships. At zero it asks the server again, which locks the app (the paywall).
  import Menu from '@lucide/svelte/icons/menu';
  import Search from '@lucide/svelte/icons/search';
  import X from '@lucide/svelte/icons/x';
  import Settings2 from '@lucide/svelte/icons/settings-2';
  import { fade, fly, scale } from 'svelte/transition';
  import { backOut, cubicIn } from 'svelte/easing';
  import { store } from '../lib/store.svelte.js';
  import { ui } from '../lib/ui.svelte.js';
  import { syncProblem } from './sync-problem.js';
  import { letterIn, letterOut } from './title-flip.js';
  import Coffee from '@lucide/svelte/icons/coffee';
  import { auth, openExternal } from '../lib/auth.svelte.js';
  import { IS_NATIVE } from '../lib/api.js';
  import { SUBSCRIBE_URL } from '../lib/models.js';
  import PAYWALL from './paywall.json';
  import { countdown } from './trial-countdown.js';
  import ProjectDial from './ProjectDial.svelte';
  import { press } from '../lib/press.js';

  /** @typedef {{ projects: { id: string, name: string }[], current: string, onpick: (id: string) => void }} Dial */
  /** dial: on a project's pages, holding the title (or Enter on it) opens the project dial to go to another project.
   * @type {{ title: string, subtitle?: string, onsettings?: (() => void) | null, dial?: Dial | null }} */
  let { title, subtitle = '', onsettings = null, dial = null } = $props();

  const ICON_BUTTON = 'spring press relative flex size-10 tv:size-12 shrink-0 items-center justify-center text-ink-muted hover:bg-surface-raised hover:text-ink';
  const SEARCH_IN = { x: 32, duration: 200, easing: backOut };
  const SEARCH_OUT = { x: 32, duration: 140, easing: cubicIn };
  const BADGE = { start: 0.3, duration: 200, easing: backOut };
  const COUNTDOWN_TICK_MS = 1_000;
  // Past zero, the server is asked again this often until it locks the app (a fast device clock gets there first).
  const RECHECK_MS = 20_000;

  let searching = $state(false);
  const problem = $derived(syncProblem(store));
  // A phone search with text in it stays open, so the filter is never applied invisibly.
  const phoneSearch = $derived(searching || !!ui.query);

  const trialEnds = $derived(auth.trialEndsAt);
  let now = $state(Date.now());
  // Ticks only while there is a trial to count down.
  $effect(() => {
    const ends = trialEnds;
    if (ends === null) return;
    now = Date.now();
    let asked = 0;
    const timer = setInterval(() => {
      now = Date.now();
      if (now < ends || now - asked < RECHECK_MS) return;
      asked = now;
      auth.refresh();
    }, COUNTDOWN_TICK_MS);
    return () => clearInterval(timer);
  });
  const left = $derived(trialEnds === null ? null : countdown(trialEnds - now, PAYWALL.units));
  const trialText = $derived(left ? PAYWALL.trialLeft.replace('{time}', left.full) : '');

  /** The membership page, in the system browser on the native apps. @param {MouseEvent} event */
  function subscribe(event) {
    if (!IS_NATIVE) return;
    event.preventDefault();
    openExternal(SUBSCRIBE_URL);
  }

  function closeSearch() {
    ui.query = '';
    searching = false;
  }

  // The project dial: open from a hold on the title (the finger's start, so it can slide on) or from the keyboard (null).
  let dialOpen = $state(false);
  /** @type {number | null} */
  let dialStart = $state(null);
  let downY = 0;
  // Leaving the project pages (Back, a link) closes the dial, so it does not pop open on the next project.
  $effect(() => {
    if (!dial) dialOpen = false;
  });

  /** The title holds like a note card (press.js): a still hold opens the dial, which then follows the same finger. @param {HTMLElement} node */
  function holdTitle(node) {
    const remember = (/** @type {PointerEvent} */ event) => (downY = event.clientY);
    node.addEventListener('pointerdown', remember);
    const action = press(node, { onhold: () => openDial(downY) });
    return () => {
      node.removeEventListener('pointerdown', remember);
      action.destroy();
    };
  }

  /** @param {number | null} startY */
  function openDial(startY) {
    dialStart = startY;
    dialOpen = true;
  }

  /** @param {KeyboardEvent} event */
  function onTitleKey(event) {
    if (!['Enter', ' ', 'ArrowDown'].includes(event.key)) return;
    event.preventDefault();
    openDial(null);
  }

  /** @param {string} id */
  function pickProject(id) {
    dialOpen = false;
    dial?.onpick(id);
  }
</script>

<header class="relative flex h-12 shrink-0 items-center gap-1 border-b border-line bg-app px-1 sm:h-14 sm:gap-2 sm:px-4 tv:h-20">
  <button class="{ICON_BUTTON} lg:hidden" aria-label={problem ? `Open navigation. ${problem.demo ? '' : 'Sync problem: '}${problem.title}` : 'Open navigation'} onclick={() => (ui.drawerOpen = true)}>
    <Menu class="size-5" />
    {#if problem}
      <span class="absolute top-2 right-2" aria-hidden="true" transition:scale={BADGE}>
        <span class="badge-breathe block size-2.5 rounded-full ring-2 ring-app {problem.demo ? 'bg-accent' : 'bg-requested'}"></span>
      </span>
    {/if}
  </button>

  <div class="min-w-0 flex-1 pl-1 sm:max-w-xs sm:flex-none sm:pl-0 lg:max-w-sm">
    <!-- One grid cell: the leaving and entering titles overlap while they animate, so nothing shifts. With no subtitle the
         title slides down half the subtitle line to sit centered (transform only; short screens hide that line anyway) -->
    <!-- On a project's pages the title is also the dial's handle: hold it, or focus it and press Enter -->
    <div class="spring grid min-w-0 {subtitle ? '' : 'translate-y-2 short:translate-y-0'} {dial ? 'cursor-pointer touch-none select-none' : ''}"
      {@attach dial ? holdTitle : undefined} role={dial ? 'button' : undefined} tabindex={dial ? 0 : undefined}
      aria-haspopup={dial ? 'listbox' : undefined} aria-expanded={dial ? dialOpen : undefined}
      title={dial ? 'Hold to switch project' : undefined} onkeydown={dial ? onTitleKey : undefined}>
      <!-- A keyed each, not {#key}: the leaving copy keeps its own text instead of showing the new title while it
           animates out. Letter by letter (title-flip.js); |global because the letters sit one block below the change. -->
      {#each [title] as shown (shown)}
        {@const letters = [...shown]}
        <h1 class="col-start-1 row-start-1 min-w-0 truncate text-fluid-lg leading-tight font-bold tracking-tight" aria-label={shown}>
          {#each letters as letter, index}<span class="inline-block whitespace-pre" aria-hidden="true"
            in:letterIn|global={{ index, count: letters.length }} out:letterOut|global={{ index, count: letters.length }}>{letter}</span>{/each}
        </h1>
      {/each}
    </div>
    <!-- Always takes its line (even empty), so pages with and without a subtitle keep the title in place -->
    <div class="short:hidden grid h-4 min-w-0">
      <!-- Keyed each like the title, so the leaving line fades out with its own text -->
      {#each [subtitle] as line (line)}
        <p class="col-start-1 row-start-1 min-w-0 truncate font-mono text-[0.6875rem] leading-4 text-ink-faint" in:fade={{ duration: 200, delay: 60 }} out:fade={{ duration: 100 }}>{line}</p>
      {/each}
    </div>
  </div>

  <!-- Board settings for the page (Features, a project); appears beside the title only where there are any -->
  {#if onsettings}
    <button class="{ICON_BUTTON} -ml-1 sm:ml-0" aria-label="{title} settings" title="{title} settings" onclick={onsettings} transition:scale={BADGE}><Settings2 class="size-5" /></button>
  {/if}

  <label class="group relative ml-auto hidden min-w-0 flex-1 items-center sm:flex sm:max-w-md">
    <Search class="pointer-events-none absolute left-3 size-4 text-ink-faint" />
    <input bind:value={ui.query} type="search" placeholder="Search notes, status, PRs" aria-label="Search"
      class="spring w-full border border-line bg-surface py-2 pr-8 pl-9 text-sm tv:text-xl text-ink placeholder:text-ink-faint hover:border-line-strong focus:border-accent focus:outline-none" />
    {#if ui.query}
      <button class="absolute right-2 text-ink-faint hover:text-ink" aria-label="Clear search" onclick={() => (ui.query = '')} transition:scale={BADGE}><X class="size-4" /></button>
    {/if}
  </label>

  {#if trialText}
    <a class="spring press flex shrink-0 items-center gap-1.5 border border-accent px-2 py-1 font-mono text-[0.6875rem] text-accent hover:bg-accent-soft tv:px-3 tv:py-2 tv:text-base"
      href={SUBSCRIBE_URL} target="_blank" rel="noopener noreferrer" title="{trialText} · {PAYWALL.dollar}" aria-label="{trialText}. {PAYWALL.dollar}" onclick={subscribe} transition:scale={BADGE}>
      <Coffee class="size-3.5 tv:size-5" /><span class="tabular-nums max-md:hidden">{trialText} ·</span><span class="tabular-nums md:hidden">{left?.short}<span class="max-sm:hidden"> ·</span></span><span class="max-sm:hidden">{PAYWALL.subscribe}</span>
    </a>
  {/if}

  <!-- Phones: a search icon in the same row; it expands over the header instead of taking a row of its own -->
  <button class="{ICON_BUTTON} sm:hidden" aria-label="Search" aria-expanded={phoneSearch} onclick={() => (searching = true)}><Search class="size-5" /></button>
  {#if phoneSearch}
    <div class="absolute inset-0 z-10 flex items-center gap-1 bg-app px-1 sm:hidden" in:fly={SEARCH_IN} out:fly={SEARCH_OUT}>
      <label class="relative flex min-w-0 flex-1 items-center">
        <Search class="pointer-events-none absolute left-3 size-4 text-ink-faint" />
        <input {@attach (node) => node.focus()} bind:value={ui.query} type="search" placeholder="Search notes, status, PRs" aria-label="Search"
          class="w-full border border-line bg-surface py-2 pr-3 pl-9 text-sm text-ink placeholder:text-ink-faint focus:border-accent focus:outline-none"
          onblur={() => !ui.query && (searching = false)} onkeydown={(event) => event.key === 'Escape' && closeSearch()} />
      </label>
      <button class={ICON_BUTTON} aria-label="Close search" onclick={closeSearch}><X class="size-5" /></button>
    </div>
  {/if}
</header>

{#if dial && dialOpen}
  <ProjectDial projects={dial.projects} current={dial.current} startY={dialStart} onpick={pickProject} onclose={() => (dialOpen = false)} />
{/if}
