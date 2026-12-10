<script>
  // Signed-in layout. Phones: one column + bottom nav + drawer. Tablets: icon rail. Desktop: full sidebar,
  // content capped at max-w-7xl. Ultra-wide: content spreads. Only lists scroll; the frame never does.
  import { onDestroy, untrack } from 'svelte';
  import { fade, fly, scale } from 'svelte/transition';
  import { backOut, cubicIn, quintOut } from 'svelte/easing';
  import Mic from '@lucide/svelte/icons/mic';
  import Sidebar from './Sidebar.svelte';
  import TopBar from './TopBar.svelte';
  import BottomNav from './BottomNav.svelte';
  import Composer from './Composer.svelte';
  import NoteGrid from './NoteGrid.svelte';
  import FeatureBoard from './FeatureBoard.svelte';
  import BoardSettings from './BoardSettings.svelte';
  import ProjectHeader from './ProjectHeader.svelte';
  import NoteEditor from './NoteEditor.svelte';
  import DemoGuard from './DemoGuard.svelte';
  import PullRequests from './PullRequests.svelte';
  import ProjectMedia from './ProjectMedia.svelte';
  import ProjectDesigns from './ProjectDesigns.svelte';
  import SelectionBar from './SelectionBar.svelte';
  import Trash from './Trash.svelte';
  import Attention from './Attention.svelte';
  import LazyPage from './LazyPage.svelte';
  import DeferredList from './DeferredList.svelte';
  import DESIGN_TEXT from './design.json';
  import ScribeTapes from './ScribeTapes.svelte';
  import SCRIBE_TEXT from './scribe.json';
  import TAPES_TEXT from './tapes.json';
  import CALENDAR_TEXT from './calendar.json';
  import PROJECTS_TEXT from './projects-board.json';
  import { scribe } from '../lib/scribe.svelte.js';
  import { mini } from '../lib/mini-scribe.svelte.js';
  import { recorder } from '../lib/recorder.svelte.js';
  import { tapeImport } from '../lib/tapes.svelte.js';
  import { tour } from '../lib/tour.svelte.js';
  import { clock } from '../lib/time.js';
  import { auth } from '../lib/auth.svelte.js';
  import ATTENTION_TEXT from './attention.json';
  import TRASH_TEXT from './trash.json';
  import { store } from '../lib/store.svelte.js';
  import { router } from '../lib/router.svelte.js';
  import { byName } from '../lib/nav-order.js';
  import { ui } from '../lib/ui.svelte.js';
  import { FEATURES_SCOPE, TRASH_DAYS } from '../lib/models.js';
  import { pageChange, pageIn, pageOut } from './page-carousel.js';

  const CONTENT = 'mx-auto w-full max-w-7xl ultrawide:max-w-none';
  const SEARCH_FIELDS = ['title', 'body', 'status', 'assignee'];
  // Switching project tabs: the new content fades in where the old was (no out transition, so nothing stacks).
  const loadDesign = () => import('./Design.svelte');
  // So does the ticket calendar, and the guided tour.
  const loadCalendar = () => import('./Calendar.svelte');
  const loadTour = () => import('./Tour.svelte');
  // Settings too: its cards (appearance, speech models, agent setup) are only needed on that page.
  const loadSettings = () => import('./Settings.svelte');
  // And the AI Garden preview.
  const loadGarden = () => import('./AIGarden.svelte');
  // And the desktop apps' mini Scribe strip.
  const loadMini = () => import('./MiniScribe.svelte');
  const loadProjects = () => import('./ProjectsBoard.svelte');
  const TAB_IN = { duration: 160 };
  const DRAWER_IN = { x: -300, duration: 260, opacity: 1, easing: quintOut };
  const DRAWER_OUT = { x: -300, duration: 180, opacity: 1, easing: cubicIn };
  const PILL = { start: 0.6, duration: 200, easing: backOut };
  const MS_PER_SECOND = 1_000;
  // Scribe and Tapes are one page with a switch (ScribeTapes.svelte): flipping it keeps the page instead of replacing it.
  const ONE_PAGE = { tapes: 'scribe' };

  // Signing out unmounts the shell: the microphone goes off with it.
  // The Scribe session and all it heard belong to one account. They go when the Shell does (sign-out, session ended),
  // and also when the account changes under a Shell that stays (another tab signed in as someone else).
  // The tape queue follows the account too: another account's uploads go, and this one's unsent recordings come back.
  $effect.pre(() => {
    const userId = auth.user?.id;
    untrack(() => {
      scribe.claim(userId);
      tapeImport.claim(userId);
      // The first time an account uses the app on this device, the guided tour opens.
      tour.offer(userId);
    });
  });
  // A recording in progress is stopped and kept on the device for its account (it uploads when they sign back in),
  // rather than left with the microphone on; the queue lets go of the account that left.
  onDestroy(() => {
    scribe.reset();
    recorder.stop();
    tapeImport.claim('');
  });
  // The mini strip unfolds too: the next screen (sign-in) needs the whole window.
  onDestroy(() => mini.exit());

  let projectTab = $state('board');
  let gardenMode = $state(false);
  // Latches once the garden has been opened: from then on it stays mounted.
  let gardenSeen = $state(false);
  $effect.pre(() => {
    if (gardenMode) gardenSeen = true;
  });
  const route = $derived(router.route);
  const pageKey = $derived(route.id ? `${route.view}/${route.id}` : ONE_PAGE[/** @type {keyof typeof ONE_PAGE} */ (route.view)] ?? route.view);
  const live = $derived(store.notes.filter((note) => !note.deleted_at));
  const project = $derived(route.view === 'project' || route.view === 'project-settings' ? store.find('projects', route.id) : null);
  // On a project's pages, holding the title opens the project dial (TopBar, ProjectDial), in the sidebar's order.
  const projectDial = $derived(project ? { projects: byName(store.projects), current: project.id, onpick: (/** @type {string} */ id) => router.go('project', id) } : null);
  const label = $derived(route.view === 'label' ? store.find('labels', route.id) : null);

  /** On-device search over text fields, PR urls/titles and label names. */
  const matches = $derived.by(() => {
    const query = ui.query.trim().toLowerCase();
    if (!query) return live;
    const labelNames = new Map(store.labels.map((entry) => [entry.id, entry.name.toLowerCase()]));
    return live.filter((note) =>
      SEARCH_FIELDS.some((field) => String(note[field] || '').toLowerCase().includes(query))
      || note.pull_requests.some((/** @type {any} */ pr) => `${pr.url} ${pr.title}`.toLowerCase().includes(query))
      || note.label_ids.some((/** @type {string} */ id) => labelNames.get(id)?.includes(query)));
  });

  const view = $derived.by(() => {
    const active = matches.filter((note) => !note.archived);
    switch (route.view) {
      case 'features': return { title: 'Features', subtitle: 'Every project, in claim order', features: active };
      case 'project': {
        const inProject = active.filter((note) => note.project_id === route.id);
        return { title: project?.name || 'Project', subtitle: project?.repo || '', features: inProject, notes: inProject };
      }
      case 'label': return { title: label?.name || 'Label', subtitle: 'Label', notes: active.filter((note) => note.label_ids.includes(route.id)) };
      case 'archive': return { title: 'Archive', subtitle: 'Archived notes and shipped work', notes: matches.filter((note) => note.archived) };
      case 'attention': return { title: ATTENTION_TEXT.title, subtitle: ATTENTION_TEXT.subtitle };
      case 'calendar': return { title: CALENDAR_TEXT.title, subtitle: CALENDAR_TEXT.subtitle };
      case 'projects': {
        const count = store.projects.filter((entry) => !entry.deleted_at).length;
        return { title: PROJECTS_TEXT.title, subtitle: count === 1 ? PROJECTS_TEXT.subtitleOne : PROJECTS_TEXT.subtitle.replace('{count}', String(count)) };
      }
      case 'design': return { title: DESIGN_TEXT.title, subtitle: DESIGN_TEXT.subtitle };
      case 'scribe': return { title: SCRIBE_TEXT.title, subtitle: SCRIBE_TEXT.subtitle };
      case 'tapes': return { title: TAPES_TEXT.title, subtitle: TAPES_TEXT.subtitle.replace('{count}', String(store.tapes.filter((tape) => !tape.deleted_at).length)) };
      case 'trash': return { title: TRASH_TEXT.title, subtitle: TRASH_TEXT.subtitle.replace('{days}', String(TRASH_DAYS)) };
      case 'settings': return { title: 'Settings', subtitle: '' };
      case 'features-settings': return { title: 'Features', subtitle: 'Board settings' };
      case 'project-settings': return { title: project?.name || 'Project', subtitle: 'Project settings' };
      default: return { title: 'All notes', subtitle: `${active.length} notes`, notes: active };
    }
  });

  // The board gear toggles between a board and its settings without stacking a duplicate history entry.
  const openSettings = $derived.by(() => {
    if (route.view === 'features') return () => router.go('features-settings');
    if (route.view === 'features-settings') return () => router.replace('features');
    if (project && route.view === 'project') return () => router.go('project-settings', project.id);
    if (project && route.view === 'project-settings') return () => router.replace('project', project.id);
    return null;
  });

  /** The cards on screen right now: what "select all" picks. */
  const visible = $derived.by(() => {
    if (route.view === 'features' || (project && projectTab === 'board')) return view.features ?? [];
    if (project && (projectTab === 'prs' || projectTab === 'media' || projectTab === 'designs')) return [];
    return (view.notes ?? []).filter((note) => ui.showsState(note));
  });

  /** Escape closes the phone drawer; Ctrl/Cmd+A outside a text field selects every card in view. @param {KeyboardEvent} event */
  function onkeydown(event) {
    if (mini.on) return;
    if (event.key === 'Escape' && ui.drawerOpen) {
      ui.drawerOpen = false;
      return;
    }
    if (event.key.toLowerCase() !== 'a' || !(event.ctrlKey || event.metaKey) || route.note || !visible.length) return;
    const target = /** @type {HTMLElement} */ (event.target);
    if (target.closest('input, textarea, select, [contenteditable]')) return;
    event.preventDefault();
    ui.selectAll(visible.map((note) => note.id));
  }

  /** Bottom-nav "+": a blank note in the current context, opened straight into the editor. */
  function newNote() {
    if (store.blockedInDemo()) return;
    const note = store.create('notes', {
      project_id: route.view === 'project' ? route.id : null,
      label_ids: route.view === 'label' ? [route.id] : [],
    });
    router.openNote(note.id);
  }

  // A selection belongs to the page it was made on.
  $effect(() => {
    route.view;
    route.id;
    projectTab;
    // untrack: clearing reads the set, which would make every new selection clear itself.
    untrack(() => ui.selected.clear());
  });

  // Page changes slide like a carousel in sidebar order (page-carousel.js); pre, so the move is set before the swap.
  $effect.pre(() => {
    const key = pageKey;
    untrack(() => pageChange(key, store));
  });

  // Leaving a project resets its tab.
  $effect(() => {
    route.id;
    projectTab = 'board';
  });
</script>

<svelte:window {onkeydown} />

<!-- Inert behind the Mini Scribe strip, so keyboard focus can't wander into the hidden app -->
<div class="flex h-full w-full overflow-hidden bg-app text-ink" inert={mini.on}>
  <aside class="hidden w-16 shrink-0 border-r border-line md:block lg:w-64 ultrawide:w-72 tv:w-80">
    <div class="h-full lg:hidden"><Sidebar compact bind:gardenMode /></div>
    <div class="hidden h-full lg:block"><Sidebar bind:gardenMode /></div>
  </aside>

  <div class="flex min-w-0 flex-1 flex-col">
    <div class="relative">
      <TopBar title={gardenMode ? 'AI Garden' : view.title} subtitle={gardenMode ? '' : view.subtitle} onsettings={gardenMode ? null : openSettings} dial={gardenMode ? null : projectDial} />
      {#if ui.selected.size}<SelectionBar notes={visible} archiveView={route.view === 'archive'} projectId={route.view === 'project' ? (project?.id ?? null) : null} />{/if}
    </div>

    <main class="relative min-h-0 flex-1 overflow-hidden">
      <!-- The AI Garden preview loads on first visit and then stays mounted, so its scene keeps its state while you look at notes -->
      {#if gardenSeen}<div class="h-full {gardenMode ? '' : 'hidden'}"><LazyPage load={loadGarden} onleave={() => (gardenMode = false)} /></div>{/if}
      {#if !gardenMode}
      {#key pageKey}
        <div class="absolute inset-0 flex flex-col" in:pageIn out:pageOut>
          {#if route.view === 'settings'}
            <LazyPage load={loadSettings} />
          {:else if route.view === 'trash'}
            <Trash />
          {:else if route.view === 'attention'}
            <Attention />
          {:else if route.view === 'calendar'}
            <!-- Every live ticket, archived ones too, filtered by the search like every other page -->
            <LazyPage load={loadCalendar} notes={matches} />
          {:else if route.view === 'design'}
            <!-- The canvas editor loads on first visit, keeping it out of the start-up bundle -->
            <LazyPage load={loadDesign} id={route.id} />
          {:else if route.view === 'projects'}
            <!-- Every project as a thumbnail card; the search box filters them -->
            <LazyPage load={loadProjects} />
          {:else if route.view === 'scribe' || route.view === 'tapes'}
            <ScribeTapes mode={route.view} />
          {:else if route.view === 'features-settings'}
            <BoardSettings />
          {:else if route.view === 'project-settings'}
            {#if project}<BoardSettings {project} />{:else}<p class="p-10 text-center text-ink-faint">This project doesn't exist on this device yet. It may still be syncing.</p>{/if}
          {:else if route.view === 'project' && !project}
            <p class="p-10 text-center text-ink-faint">This project doesn't exist on this device yet. It may still be syncing.</p>
          {:else if route.view === 'project' || route.view === 'features'}
            {#if project}<ProjectHeader {project} features={view.features ?? []} tab={projectTab} ontab={(tab) => (projectTab = tab)} />{/if}
            {#if route.view !== 'project' || projectTab === 'board'}
              <div class="{CONTENT} p-2 sm:p-4 short:hidden" in:fade={TAB_IN}>
                <Composer projectId={project?.id ?? null} />
              </div>
              <div class="{CONTENT} min-h-0 flex-1 pb-2 sm:px-4 sm:pb-4" in:fade={TAB_IN}>
                <!-- Big boards and grids mount after the page has slid in, behind a spinner (DeferredList.svelte); short ones draw at once -->
                <DeferredList count={view.features?.length ?? 0}><FeatureBoard features={view.features ?? []} scope={project ? project.id : FEATURES_SCOPE} showProject={!project} /></DeferredList>
              </div>
            {:else if projectTab === 'media' && project}
              <div class="{CONTENT} min-h-0 flex-1 px-2 sm:px-4" in:fade={TAB_IN}><ProjectMedia notes={view.features ?? []} /></div>
            {:else if projectTab === 'designs' && project}
              <div class="{CONTENT} min-h-0 flex-1 px-2 sm:px-4" in:fade={TAB_IN}><ProjectDesigns {project} /></div>
            {:else if projectTab === 'prs' && project}
              <div class="{CONTENT} min-h-0 flex-1" in:fade={TAB_IN}>
                {#if project.repo}
                  <PullRequests {project} />
                {:else}
                  <p class="px-4 py-12 text-center text-sm text-ink-muted">Link a GitHub repo above to see its pull requests here.</p>
                {/if}
              </div>
            {:else}
              <div class="min-h-0 flex-1 overflow-y-auto" in:fade={TAB_IN}>
                <div class="{CONTENT} px-2 pt-2 sm:px-4 sm:pt-4"><Composer projectId={project?.id ?? null} /></div>
                <div class="{CONTENT} pb-6 sm:px-4"><DeferredList count={view.notes?.length ?? 0}><NoteGrid notes={view.notes ?? []} showProject={false} projectId={project?.id ?? null} empty="No notes in this project yet." /></DeferredList></div>
              </div>
            {/if}
          {:else}
            <div class="min-h-0 flex-1 overflow-y-auto">
              {#if route.view !== 'archive'}
                <div class="{CONTENT} px-2 pt-2 sm:px-4 sm:pt-4"><Composer labelId={label?.id ?? null} /></div>
              {/if}
              <div class="{CONTENT} pb-6 sm:px-4">
                <DeferredList count={view.notes?.length ?? 0}><NoteGrid notes={view.notes ?? []} empty={ui.query ? 'No matches.' : route.view === 'archive' ? 'Nothing archived.' : 'Capture your first idea above.'} /></DeferredList>
              </div>
            </div>
          {/if}
        </div>
      {/key}
      {/if}
    </main>

    <div class="md:hidden"><BottomNav onnew={newNote} /></div>
  </div>

  {#if ui.drawerOpen}
    <div class="fixed inset-0 z-40 flex pt-[env(safe-area-inset-top)] lg:hidden">
      <button class="absolute inset-0 bg-scrim" aria-label="Close navigation" onclick={() => (ui.drawerOpen = false)} in:fade={{ duration: 220 }} out:fade={{ duration: 180 }}></button>
      <div class="relative h-full w-72 max-w-[85vw] border-r border-line" in:fly={DRAWER_IN} out:fly={DRAWER_OUT}>
        <Sidebar bind:gardenMode />
      </div>
    </div>
  {/if}

  <!-- Scribe keeps listening while you move around: this pill says so on every other page and leads back to it.
       It floats over the top-right corner of the page, clear of the bottom nav and the composer. -->
  {#if scribe.listening && route.view !== 'scribe'}
    <button class="spring press fixed top-[calc(3.5rem+env(safe-area-inset-top))] right-2 z-30 flex items-center gap-2 border border-accent bg-accent-soft px-2.5 py-1.5 text-xs text-ink sm:top-[calc(4rem+env(safe-area-inset-top))] sm:right-4 tv:top-24 tv:text-lg"
      aria-label={SCRIBE_TEXT.pill} title={SCRIBE_TEXT.pill} onclick={() => router.go('scribe')} transition:scale={PILL}>
      <span class="live-dot size-2 shrink-0 rounded-full bg-accent" aria-hidden="true"></span><Mic class="size-3.5 shrink-0" />
      <!-- A ticket just written takes over the pill for a moment; otherwise it shows your words as you speak -->
      <span class="min-w-0 max-w-[60vw] truncate sm:max-w-80">
        {#if scribe.recent[0]}
          {#key scribe.recent[0].id}<span class="text-complete" in:fade={{ duration: 150 }}>{SCRIBE_TEXT[scribe.recent[0].kind]}: {scribe.recent[0].title}</span>{/key}
        {:else}
          {scribe.interim || (scribe.thinking ? SCRIBE_TEXT.thinking : SCRIBE_TEXT.listening)}
        {/if}
      </span>
      {#if scribe.made}<span class="shrink-0 font-mono text-complete">{scribe.made}</span>{/if}
    </button>
  {/if}

  <!-- The recorder keeps going too: same corner, leading back to Scribe -->
  {#if recorder.recording && route.view !== 'scribe' && route.view !== 'tapes'}
    <button class="spring press fixed top-[calc(3.5rem+env(safe-area-inset-top))] right-2 z-30 flex items-center gap-2 border border-accent bg-accent-soft px-2.5 py-1.5 text-xs text-ink sm:top-[calc(4rem+env(safe-area-inset-top))] sm:right-4 tv:top-24 tv:text-lg"
      aria-label={SCRIBE_TEXT.recorder.pill} title={SCRIBE_TEXT.recorder.pill} onclick={() => router.go('scribe')} transition:scale={PILL}>
      <span class="live-dot size-2 shrink-0 rounded-full bg-accent" aria-hidden="true"></span>
      <span>{SCRIBE_TEXT.recorder.recordingShort}</span>
      <span class="font-mono tabular-nums">{clock(recorder.elapsed / MS_PER_SECOND)}</span>
    </button>
  {/if}

  {#if route.note}
    {#key route.note}<NoteEditor id={route.note} />{/key}
  {/if}

  {#if tour.open}<LazyPage load={loadTour} />{/if}

  {#if store.demo}<DemoGuard />{/if}
</div>

<!-- Desktop apps: the window folded into the always-on-top Scribe strip covers everything else -->
{#if mini.on}<LazyPage load={loadMini} />{/if}
