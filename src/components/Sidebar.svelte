<script>
  // Navigation: views, projects and labels. Full width on desktop, icon rail on tablets (compact), drawer on phones.
  // Projects and Labels scroll inside their own capped boxes; LOWER_NAV holds future tabs right above the footer.
  // Top: logo, wordmark and the sync icon, the same height as the top bar so their bottom lines meet. Bottom: the app
  // version, the archive and the trash (no count badges; the counts are in their tooltips) and a settings cog; the rail stacks the buttons. The Made by DOGS
  // sticker lives in Settings → About.
  import Inbox from '@lucide/svelte/icons/inbox';
  import Kanban from '@lucide/svelte/icons/kanban';
  import CalendarDays from '@lucide/svelte/icons/calendar-days';
  import Archive from '@lucide/svelte/icons/archive';
  import Building2 from '@lucide/svelte/icons/building-2';
  import Sprout from '@lucide/svelte/icons/sprout';
  import Trash2 from '@lucide/svelte/icons/trash-2';
  import Settings from '@lucide/svelte/icons/settings';
  import Plus from '@lucide/svelte/icons/plus';
  import Pencil from '@lucide/svelte/icons/pencil';
  import Check from '@lucide/svelte/icons/check';
  import Trash from '@lucide/svelte/icons/trash';
  import Tag from '@lucide/svelte/icons/tag';
  import Group from '@lucide/svelte/icons/group';
  import ChevronDown from '@lucide/svelte/icons/chevron-down';
  import BellDot from '@lucide/svelte/icons/bell-dot';
  import Network from '@lucide/svelte/icons/network';
  import Mic from '@lucide/svelte/icons/mic';
  import LayoutGrid from '@lucide/svelte/icons/layout-grid';
  import ArrowUpDown from '@lucide/svelte/icons/arrow-up-down';
  import GripVertical from '@lucide/svelte/icons/grip-vertical';
  import { projectOrder } from '../lib/project-order.svelte.js';
  import { needsYou } from './attention.js';
  import { tick } from 'svelte';
  import { flip } from 'svelte/animate';
  import { fade, slide } from 'svelte/transition';
  import logo from '../assets/dogs-logo-cropped.png';
  import SyncStatus from './SyncStatus.svelte';
  import { store } from '../lib/store.svelte.js';
  import { router } from '../lib/router.svelte.js';
  import { ui } from '../lib/ui.svelte.js';
  import { DOT_BG } from '../lib/colors.js';
  import { MAX_NAME, NEEDS_YOU_ENABLED, projectKey } from '../lib/models.js';
  import { trashItems } from './trash.js';
  import { APP_VERSION } from '../lib/version.js';
  import { byName } from '../lib/nav-order.js';

  /** @type {{ compact?: boolean }} */
  let { compact = false, gardenMode = $bindable(false) } = $props();

  // Destinations above the archive/settings footer. Empty for now; new tabs land here (see the markup).
  /** @type {{ view: string, label: string, icon: any }[]} */
  const LOWER_NAV = [];
  // Projects and Labels each scroll in their own box: it shrinks with the sidebar and is capped at about seven rows.
  // relative: the list is its rows' offsetParent, so scrolling the open one into view measures from the list's top.
  const LIST = 'relative min-h-0 shrink overflow-x-hidden overflow-y-auto overscroll-contain';
  const LIST_CAP = 'max-h-64 short:max-h-32 tv:max-h-96';
  const NAV = [
    ...(NEEDS_YOU_ENABLED ? [{ view: 'attention', label: 'Needs you', icon: BellDot }] : []),
    { view: 'notes', label: 'All notes', icon: Inbox },
    { view: 'features', label: 'Features', icon: Kanban },
    { view: 'calendar', label: 'Calendar', icon: CalendarDays },
    { view: 'design', label: 'Design', icon: Network },
    // Scribe and Tapes are one page with a switch in its corner; either side lights this row.
    { view: 'scribe', label: 'Scribe', icon: Mic, also: 'tapes' },
  ];
  const ITEM = 'transition-colors duration-150 ease-out group relative flex w-full items-center gap-3 px-4 py-2.5 short:py-1.5 text-left text-sm tv:text-xl text-ink-muted hover:bg-surface-raised hover:text-ink active:bg-accent-soft';
  const ACTIVE = 'bg-accent-soft text-ink';
  // The red bar on the active row is always there and scales in and out, so switching pages never pops.
  // Keep the indicator inside its row: spring overshoot creates temporary scroll overflow on the last item.
  const INDICATOR = 'pointer-events-none absolute inset-y-0 left-0 w-0.5 origin-center bg-accent transition-transform duration-150 ease-out';
  // Section headers: the + sits in the count column (same right edge as the project counts), centered on the label.
  const SECTION = 'mt-3 flex items-center justify-between border-t border-line px-4 pt-3 pb-1';
  const SECTION_LABEL_TEXT = 'font-mono text-[0.6875rem] tv:text-sm uppercase tracking-widest';
  const SECTION_LABEL = `${SECTION_LABEL_TEXT} text-ink-faint`;
  const SECTION_BUTTON = 'spring press -my-1 p-1 text-ink-faint hover:text-accent';
  // The section name folds its list; the chevron turns to point at the closed list. In Projects the chevron alone folds
  // and the name opens the Projects page (every project as a card).
  const SECTION_TOGGLE = 'spring press -mx-1 -my-1 flex items-center gap-1 px-1 py-1 hover:text-ink';
  const FOLD_MS = 180;
  // Same heights as the TopBar header (h-12 sm:h-14 tv:h-20).
  const HEADER_HEIGHT = 'h-12 sm:h-14 tv:h-20';
  const FOOTER_BUTTON = 'spring press relative flex size-9 tv:size-12 items-center justify-center hover:bg-surface-raised';
  // Reorganizing: how close (px) to the project list's top or bottom edge a drag starts scrolling it...
  const DRAG_EDGE_PX = 24;
  // ...and how far (px) it scrolls each frame while held there.
  const DRAG_SCROLL_PX = 6;
  // The grips slide in from the left when reorganizing starts.
  const GRIP_SLIDE = /** @type {const} */ ({ axis: 'x', duration: 150 });
  /** Arrow key on a project's grip -> how far it moves. */
  const MOVE_KEYS = { ArrowUp: -1, ArrowDown: 1 };

  let newProject = $state('');
  let newLabel = $state('');
  let addingProject = $state(false);
  let projectError = $state('');
  let addingLabel = $state(false);
  let editingLabels = $state(false);
  // Reorganize: every project row grows a grip; drag it (or focus it and press the arrow keys) to set your own order.
  let reorganizing = $state(false);
  let draggingProject = $state('');
  /** @type {HTMLElement | undefined} */
  let projectList = $state();
  /** @type {HTMLButtonElement | undefined} */
  let reorganizeButton = $state();

  const projects = $derived(projectOrder.sort(store.projects, store.notes));
  const labels = $derived(byName(store.labels));
  const archivedCount = $derived(store.notes.filter((note) => note.archived && !note.deleted_at).length);
  // Read on each change to the store; the page itself keeps the countdown fresh.
  const trashCount = $derived(trashItems(Date.now()).length);
  // Read on each change to the store; the Needs you page itself re-checks snoozes every minute.
  const attentionCount = $derived(NEEDS_YOU_ENABLED ? needsYou(Date.now()).length : 0);
  /** Open (not complete) features per project, for the badge. */
  const openCounts = $derived.by(() => {
    /** @type {Record<string, number>} */
    const counts = {};
    for (const note of store.notes) {
      if (note.deleted_at || note.archived || note.kind !== 'feature' || note.state === 'complete' || !note.project_id) continue;
      counts[note.project_id] = (counts[note.project_id] || 0) + 1;
    }
    return counts;
  });

  /** @param {string} view @param {string} [id] */
  function go(view, id = '') {
    router.go(view, id);
    ui.drawerOpen = false;
  }

  /** @param {SubmitEvent} event */
  function addProject(event) {
    event.preventDefault();
    const name = newProject.trim();
    if (!name) return;
    // One project per name (projectKey: case and accents folded the same way the server does).
    if (projects.some((other) => projectKey(other.name) === projectKey(name))) {
      projectError = `You already have a project called "${name}".`;
      return;
    }
    const project = store.create('projects', { name });
    ui.newProjectId = project.id;
    newProject = '';
    addingProject = false;
    go('project', project.id);
  }

  /** @param {SubmitEvent} event */
  function addLabel(event) {
    event.preventDefault();
    const name = newLabel.trim();
    if (!name) return;
    store.create('labels', { name });
    newLabel = '';
  }

  /** The reorganize button. Only an actual move switches to the custom order, so a look-and-leave keeps your mode. */
  function toggleReorganize() {
    reorganizing = !reorganizing;
    draggingProject = '';
    moveAnnouncement = '';
    if (reorganizing) ui.toggleFolded('projects', true);
  }

  /** Moves a project to a row, starting from the order on screen, and makes that the custom order (saved unless keep = false). @param {string} id @param {number} to @param {boolean} [keep] */
  function moveProject(id, to, keep = true) {
    const ids = projects.map((project) => project.id);
    const from = ids.indexOf(id);
    if (from < 0 || to < 0 || to >= ids.length || to === from) return;
    ids.splice(from, 1);
    ids.splice(to, 0, id);
    projectOrder.setCustom(ids, keep);
  }

  // Where the dragging pointer is; a frame loop reads it so a pointer held still at an edge keeps the list scrolling.
  let dragY = 0;

  let dragPointer = -1;
  // Read out after each arrow-key move (screen readers don't announce a changed label on the focused grip).
  let moveAnnouncement = $state('');
  let dragLoop = 0;

  /** No pointer capture: the grip moves in the DOM as rows reorder, which would drop it. The window follows the drag. @param {PointerEvent} event @param {string} id */
  function startDrag(event, id) {
    if (!event.isPrimary || event.button !== 0) return;
    event.preventDefault();
    draggingProject = id;
    dragPointer = event.pointerId;
    dragY = event.clientY;
    dragLoop = requestAnimationFrame(dragFrame);
  }

  /** A move with no button held means the release happened outside the window: the drag ends there. @param {PointerEvent} event */
  function followDrag(event) {
    if (!draggingProject || event.pointerId !== dragPointer) return;
    if (!event.buttons) {
      stopDrag();
      return;
    }
    dragY = event.clientY;
  }

  /** @param {PointerEvent} event */
  function endDrag(event) {
    if (event.pointerId === dragPointer) stopDrag();
  }

  function stopDrag() {
    cancelAnimationFrame(dragLoop);
    // The drag kept its moves in memory; they're saved once, here.
    if (projectOrder.mode === 'custom') projectOrder.keep();
    draggingProject = '';
    dragPointer = -1;
  }

  /** Each frame of a drag: scroll near the list's edges, then place the row under the pointer. */
  function dragFrame() {
    if (!draggingProject || !projectList) return;
    const box = projectList.getBoundingClientRect();
    if (dragY < box.top + DRAG_EDGE_PX) projectList.scrollTop -= DRAG_SCROLL_PX;
    else if (dragY > box.bottom - DRAG_EDGE_PX) projectList.scrollTop += DRAG_SCROLL_PX;
    // Rows are measured by offsetTop, which ignores the flip animation's transforms, so a moving row never bounces back.
    const y = dragY - box.top + projectList.scrollTop;
    const rows = /** @type {HTMLElement[]} */ ([...projectList.querySelectorAll('[data-project-id]')]);
    const over = rows.findIndex((row) => y >= row.offsetTop && y < row.offsetTop + row.offsetHeight);
    moveProject(draggingProject, over >= 0 ? over : y < 0 ? 0 : rows.length - 1, false);
    dragLoop = requestAnimationFrame(dragFrame);
  }

  /** @param {KeyboardEvent} event @param {string} id @param {number} index */
  function gripKey(event, id, index) {
    const step = MOVE_KEYS[/** @type {keyof typeof MOVE_KEYS} */ (event.key)];
    if (event.key === 'Escape') {
      // Stop here: the Shell's Escape would also close the phone drawer.
      event.preventDefault();
      event.stopPropagation();
      toggleReorganize();
      // The grip goes away with the mode: focus lands on the button that brings it back.
      tick().then(() => reorganizeButton?.focus());
      return;
    }
    if (!step) return;
    event.preventDefault();
    const to = index + step;
    // At either end the key does nothing, and nothing is read out.
    if (to < 0 || to >= projects.length) return;
    const name = projects[index]?.name ?? '';
    moveProject(id, to);
    moveAnnouncement = `${name} moved to ${to + 1} of ${projects.length}`;
    // Moving a row in the DOM drops its focus; hand it back so the arrows can keep going.
    tick().then(() => /** @type {HTMLElement | null | undefined} */ (projectList?.querySelector(`[data-project-id="${id}"] button`))?.focus());
  }

  /** @type {HTMLElement | undefined} */
  let lists = $state();
  // The open project or label scrolls into view inside its list when you navigate to it.
  $effect(() => {
    router.route.view;
    router.route.id;
    tick().then(() => {
      const item = /** @type {HTMLElement | null | undefined} */ (lists?.querySelector('[role="group"] [aria-current="page"]'));
      const box = /** @type {HTMLElement | null | undefined} */ (item?.closest('[role="group"]'));
      if (!item || !box) return;
      // Scroll only the list itself (scrollIntoView could also move the clipped sidebar around it).
      const top = item.offsetTop;
      if (top < box.scrollTop) box.scrollTop = top;
      else if (top + item.offsetHeight > box.scrollTop + box.clientHeight) box.scrollTop = top + item.offsetHeight - box.clientHeight;
    });
  });

  const active = (/** @type {string} */ view, id = '') => router.route.view === view && (!id || router.route.id === id);
  /** A top nav row is lit by its own page, or the other side of a two-sided one. @param {{ view: string, also?: string }} item */
  const lit = (item) => active(item.view) || (Boolean(item.also) && active(item.also ?? ''));
</script>

<!-- A drag ends on release, on losing the window, or when the pointer leaves the page (a release out there is never seen) -->
<svelte:window onpointermove={followDrag} onpointerup={endDrag} onpointercancel={endDrag} onblur={() => draggingProject && stopDrag()} />
<svelte:document onmouseleave={() => draggingProject && stopDrag()} />

<nav class="flex h-full min-h-0 flex-col bg-app" aria-label="Main">
  <!-- HEADER_HEIGHT matches TopBar's header, so the two bottom borders form one line across the screen -->
  <div class="relative z-20 flex shrink-0 items-center border-b border-line {HEADER_HEIGHT} {compact ? 'flex-col justify-center' : 'gap-2.5 pr-2 pl-4'}">
    <img src={logo} alt="DOGS logo" class="{compact ? 'size-6' : 'size-7'} object-contain spring hover:rotate-12 tv:size-9" />
    {#if !compact}
      <span class="min-w-0 flex-1 truncate text-base tv:text-2xl font-black tracking-tight">word<span class="text-accent">smith</span></span>
    {/if}
    <SyncStatus {compact} />
  </div>

  <!-- Top nav, then Projects and Labels: each list scrolls inside its own capped box, so neither crowds the other or
       the tabs below. When the sidebar is short, both lists shrink and scroll; if even that isn't enough (a 320px-tall
       window with both add forms open), the whole column scrolls, so nothing is ever cut off. -->
  <div class="flex min-h-0 flex-1 flex-col overflow-x-hidden overflow-y-auto py-2 {gardenMode ? 'hidden' : ''}" bind:this={lists}>
    {#each NAV as item (item.view)}
      <button class="{ITEM} {lit(item) ? ACTIVE : ''} {compact ? 'justify-center px-0' : ''}" onclick={() => go(item.view)} title={item.view === 'attention' && attentionCount ? `${item.label}, ${attentionCount}` : item.label} aria-current={lit(item) ? 'page' : undefined}>
        <span class="{INDICATOR} {lit(item) ? 'scale-y-100' : 'scale-y-0'}"></span>
        <span class="relative flex shrink-0">
          <item.icon class="size-4 tv:size-6 shrink-0" />
          {#if compact && item.view === 'attention' && attentionCount}<span class="absolute -top-1 -right-1 size-2 rounded-full bg-accent" in:fade={{ duration: 150 }}></span>{/if}
        </span>
        {#if !compact}
          <span class="min-w-0 flex-1 truncate">{item.label}</span>
          {#if item.view === 'attention' && attentionCount}<span class="min-w-5 bg-accent px-1 text-center font-mono text-xs tabular-nums text-accent-ink" in:fade={{ duration: 150 }}>{attentionCount}</span>{/if}
        {/if}
      </button>
    {/each}

    {#if compact}
      <!-- Rail: a plain divider, then the Projects page. New projects and their counts live in the full sidebar (drawer), not floating here. -->
      <div class="mx-3 my-2 border-t border-line" role="separator"></div>
      <button class="{ITEM} {active('projects') ? ACTIVE : ''} justify-center px-0" onclick={() => go('projects')} title="Projects" aria-label="Projects" aria-current={active('projects') ? 'page' : undefined}>
        <span class="{INDICATOR} {active('projects') ? 'scale-y-100' : 'scale-y-0'}"></span>
        <LayoutGrid class="size-4 tv:size-6 shrink-0" />
      </button>
    {:else}
      <div class={SECTION}>
        <div class="flex min-w-0 items-center gap-1">
          <button class="{SECTION_LABEL} {SECTION_TOGGLE}" aria-label={ui.folded.has('projects') ? 'Show the project list' : 'Hide the project list'} aria-expanded={!ui.folded.has('projects')} aria-controls="sidebar-projects" onclick={() => ui.toggleFolded('projects')}>
            <ChevronDown class="size-3 spring {ui.folded.has('projects') ? '-rotate-90' : ''}" />
          </button>
          <button class="{SECTION_LABEL_TEXT} {SECTION_TOGGLE} {active('projects') ? 'text-accent' : 'text-ink-faint'}" title="All projects" aria-current={active('projects') ? 'page' : undefined} onclick={() => go('projects')}>Projects</button>
        </div>
        <div class="-mr-1 flex gap-1">
          <button class="{SECTION_BUTTON} {reorganizing ? 'text-accent' : ''}" title={reorganizing ? 'Done reorganizing' : 'Reorganize projects'} aria-label={reorganizing ? 'Done reorganizing projects' : 'Reorganize projects'} aria-pressed={reorganizing} onclick={toggleReorganize} bind:this={reorganizeButton}>
            {#key reorganizing}
              <span class="icon-swap flex">{#if reorganizing}<Check class="size-4" />{:else}<ArrowUpDown class="size-4" />{/if}</span>
            {/key}
          </button>
          <button class={SECTION_BUTTON} title="New project" aria-label="New project" aria-expanded={addingProject} onclick={() => { addingProject = !addingProject; projectError = ''; ui.toggleFolded('projects', true); }}>
            <span class="flex spring {addingProject ? 'rotate-45' : ''}"><Plus class="size-4" /></span>
          </button>
        </div>
      </div>
    {/if}
    {#if addingProject && !compact}
      <form class="px-4 py-1" onsubmit={addProject} transition:slide={{ duration: 150 }}>
        <input {@attach (node) => node.focus()} bind:value={newProject} maxlength={MAX_NAME} placeholder="Project name" aria-label="New project name"
          class="w-full border border-line-strong bg-surface px-2 py-1.5 text-sm text-ink placeholder:text-ink-faint focus:border-accent focus:outline-none"
          aria-describedby={projectError ? 'new-project-name-error' : undefined} oninput={() => (projectError = '')}
          onkeydown={(event) => { if (event.key === 'Escape') { addingProject = false; projectError = ''; } }} />
        {#if projectError}<p id="new-project-name-error" class="mt-1 text-xs text-accent" role="alert" transition:slide={{ duration: 150 }}>{projectError}</p>{/if}
      </form>
    {/if}
    {#if reorganizing}<p class="sr-only" role="status">{moveAnnouncement}</p>{/if}
    {#if compact || !ui.folded.has('projects')}
    <div id={compact ? undefined : 'sidebar-projects'} class="{LIST} {compact ? '' : LIST_CAP}" role="group" aria-label="Projects" transition:slide={{ duration: FOLD_MS }} bind:this={projectList}>
    {#each projects as project, index (project.id)}
      {@const moving = reorganizing && !compact}
      <div animate:flip={{ duration: 150 }} class="flex {draggingProject === project.id ? 'relative z-10 bg-surface-raised shadow-lg' : ''}" data-project-id={project.id}>
        {#if moving}
          <!-- The grip: drag it, or focus it and use the arrow keys. touch-none keeps a phone from scrolling instead. -->
          <button class="spring flex shrink-0 cursor-grab touch-none items-center pl-2 text-ink-faint hover:text-accent focus-visible:text-accent active:cursor-grabbing"
            aria-label="Move {project.name}, {index + 1} of {projects.length}. Use the arrow keys" title="Drag to reorder"
            onpointerdown={(event) => startDrag(event, project.id)} onkeydown={(event) => gripKey(event, project.id, index)}
            transition:slide={GRIP_SLIDE}>
            <GripVertical class="size-4" />
          </button>
        {/if}
        <button class="{ITEM} {active('project', project.id) ? ACTIVE : ''} min-w-0 {compact ? 'justify-center px-0' : ''}" onclick={() => go('project', project.id)}
          title={openCounts[project.id] ? `${project.name}, ${openCounts[project.id]} open` : project.name} aria-current={active('project', project.id) ? 'page' : undefined}>
          <span class="{INDICATOR} {active('project', project.id) ? 'scale-y-100' : 'scale-y-0'}"></span>
          {#if compact}
            <span class="flex size-7 items-center justify-center border border-line font-mono text-xs uppercase text-ink">{project.name.slice(0, 2)}</span>
          {:else}
            <span class="size-2 shrink-0 rounded-full {DOT_BG[/** @type {keyof typeof DOT_BG} */ (project.color)] || DOT_BG.default}"></span>
            <span class="min-w-0 flex-1 truncate">{project.name}</span>
            {#if openCounts[project.id]}<span class="min-w-4 text-right font-mono text-xs tabular-nums text-ink-faint">{openCounts[project.id]}</span>{/if}
          {/if}
        </button>
      </div>
    {/each}
    </div>
    {/if}

    {#if !compact}
      <div class={SECTION}>
        <button class="{SECTION_LABEL} {SECTION_TOGGLE}" aria-expanded={!ui.folded.has('labels')} aria-controls="sidebar-labels" onclick={() => ui.toggleFolded('labels')}>
          <ChevronDown class="size-3 spring {ui.folded.has('labels') ? '-rotate-90' : ''}" />Labels
        </button>
        <div class="-mr-1 flex gap-1">
          <button class={SECTION_BUTTON} title={editingLabels ? 'Done editing' : 'Edit labels'} aria-label={editingLabels ? 'Done editing labels' : 'Edit labels'} onclick={() => { editingLabels = !editingLabels; ui.toggleFolded('labels', true); }}>
            {#key editingLabels}
              <span class="icon-swap flex">{#if editingLabels}<Check class="size-4" />{:else}<Pencil class="size-4" />{/if}</span>
            {/key}
          </button>
          <button class={SECTION_BUTTON} title="New label" aria-label="New label" aria-expanded={addingLabel} onclick={() => { addingLabel = !addingLabel; ui.toggleFolded('labels', true); }}>
            <span class="flex spring {addingLabel ? 'rotate-45' : ''}"><Plus class="size-4" /></span>
          </button>
        </div>
      </div>
      {#if addingLabel}
        <form class="px-4 py-1" onsubmit={addLabel} transition:slide={{ duration: 150 }}>
          <input {@attach (node) => node.focus()} bind:value={newLabel} maxlength={MAX_NAME} placeholder="Label name, Enter to add" aria-label="Label name"
            class="w-full border border-line-strong bg-surface px-2 py-1.5 text-sm text-ink placeholder:text-ink-faint focus:border-accent focus:outline-none"
            onkeydown={(event) => event.key === 'Escape' && (addingLabel = false)} />
        </form>
      {/if}
      {#if !ui.folded.has('labels')}
      <div id="sidebar-labels" class="{LIST} {LIST_CAP}" role="group" aria-label="Labels" transition:slide={{ duration: FOLD_MS }}>
      {#each labels as label (label.id)}
        <div animate:flip={{ duration: 150 }}>
          {#if editingLabels}
            <div class="flex items-center gap-2 px-4 py-1" transition:slide={{ duration: 150 }}>
              {#if label.group_id}<Group class="size-4 shrink-0 text-ink-faint" />{:else}<Tag class="size-4 shrink-0 text-ink-faint" />{/if}
              <input value={label.name} maxlength={MAX_NAME} aria-label="Rename label"
                class="min-w-0 flex-1 border border-line bg-surface px-2 py-1 text-sm text-ink focus:border-accent focus:outline-none"
                onchange={(event) => event.currentTarget.value.trim() && store.update('labels', label.id, { name: event.currentTarget.value.trim() })} />
              <button class="spring press -mr-1 p-1 text-ink-faint hover:text-accent" aria-label="Delete label {label.name}" title="Delete label" onclick={() => store.remove('labels', label.id)}><Trash class="size-4" /></button>
            </div>
          {:else}
            <div transition:slide={{ duration: 150 }}>
              <button class="{ITEM} {active('label', label.id) ? ACTIVE : ''}" onclick={() => go('label', label.id)} aria-current={active('label', label.id) ? 'page' : undefined}>
                <span class="{INDICATOR} {active('label', label.id) ? 'scale-y-100' : 'scale-y-0'}"></span>
                <!-- A note group's label (labels.group_id, src/lib/groups.js) wears the group icon -->
                {#if label.group_id}<Group class="size-4 shrink-0" />{:else}<Tag class="size-4 shrink-0" />{/if}
                <span class="truncate">{label.name}</span>
              </button>
            </div>
          {/if}
        </div>
      {/each}
      </div>
      {/if}
    {/if}
  </div>

  {#if gardenMode}
    <div class="flex min-h-0 flex-1 items-start gap-2 px-4 py-5 {compact ? 'justify-center px-1' : ''}" aria-label="City district">
      <Building2 class="size-4 shrink-0 text-complete" />
      {#if !compact}<span class="font-mono text-xs text-ink-faint">District 01</span>{/if}
    </div>
  {/if}

  <!-- Lower tabs: more destinations go here, right above the footer, by adding to LOWER_NAV. Same look as the top nav. -->
  {#if LOWER_NAV.length}
    <div class="shrink-0 border-t border-line py-1">
      {#each LOWER_NAV as item (item.view)}
        <button class="{ITEM} {active(item.view) ? ACTIVE : ''} {compact ? 'justify-center px-0' : ''}" onclick={() => go(item.view)} title={item.label} aria-current={active(item.view) ? 'page' : undefined}>
          <span class="{INDICATOR} {active(item.view) ? 'scale-y-100' : 'scale-y-0'}"></span>
          <item.icon class="size-4 tv:size-6 shrink-0" />
          {#if !compact}<span>{item.label}</span>{/if}
        </button>
      {/each}
    </div>
  {/if}

  <div class="shrink-0 border-t border-line">
    <button class="{ITEM} {gardenMode ? 'bg-complete-soft text-complete' : 'text-ink-muted'} {compact ? 'justify-center px-0' : ''}"
      onclick={() => { gardenMode = !gardenMode; ui.drawerOpen = false; }} title="AI Garden" aria-label="Toggle AI Garden" aria-pressed={gardenMode}>
      <span class="flex spring"><Sprout class="size-4 tv:size-6 shrink-0" /></span>
      {#if !compact}<span class="font-semibold">AI Garden</span>{/if}
    </button>
    <div class="flex items-center {compact ? 'flex-col justify-center gap-0.5 py-1' : 'gap-0.5 py-1 pr-1.5 pl-4'}">
      {#if !compact}<span class="mr-auto font-mono text-[0.6875rem] tv:text-sm text-ink-faint selectable" title="wordsmith version">v{APP_VERSION}</span>{/if}
      <button class="{FOOTER_BUTTON} {active('archive') ? 'bg-accent-soft text-accent' : 'text-ink-muted hover:text-ink'}" onclick={() => go('archive')}
        title={archivedCount ? `Archive, ${archivedCount} archived` : 'Archive'} aria-label={archivedCount ? `Archive, ${archivedCount} archived` : 'Archive'} aria-current={active('archive') ? 'page' : undefined}>
        <span class="flex spring {active('archive') ? '-translate-y-px scale-110' : ''}"><Archive class="size-4 tv:size-6" /></span>
      </button>
      <button class="{FOOTER_BUTTON} {active('trash') ? 'bg-accent-soft text-accent' : 'text-ink-muted hover:text-ink'}" onclick={() => go('trash')}
        title={trashCount ? `Trash, ${trashCount} deleted` : 'Trash'} aria-label={trashCount ? `Trash, ${trashCount} deleted` : 'Trash'} aria-current={active('trash') ? 'page' : undefined}>
        <span class="flex spring {active('trash') ? '-translate-y-px scale-110' : ''}"><Trash2 class="size-4 tv:size-6" /></span>
      </button>
      <button class="{FOOTER_BUTTON} {active('settings') ? 'text-accent' : 'text-ink-muted hover:text-ink'}"
        onclick={() => go('settings')} title={compact ? `Settings (v${APP_VERSION})` : 'Settings'} aria-label="Settings" aria-current={active('settings') ? 'page' : undefined}>
        <span class="flex spring {active('settings') ? 'rotate-90' : ''}"><Settings class="size-4 tv:size-6" /></span>
      </button>
    </div>
  </div>
</nav>
