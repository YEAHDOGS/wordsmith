<script>
  // Project dial: every project on a half wheel at the left edge, opened by holding the project title (TopBar). The
  // finger that held the title can keep going: sliding up or down turns the wheel one project per row, and letting go
  // opens the one under the band. A hold let go without sliding leaves the wheel open: tap a project, or press on the
  // wheel and slide again. Keys: arrows, Page Up/Down, Home, End, Enter to open, Escape to close. A mouse wheel turns it
  // one project per notch. Tapping outside closes it. Row placement and the slide math are in lib/dial.js.
  import { fade } from 'svelte/transition';
  import { untrack } from 'svelte';
  import { slideTo, keyTo, rimPlace } from '../lib/dial.js';
  import { buzz } from '../lib/press.js';

  /** @type {{ projects: { id: string, name: string }[], current: string, startY: number | null, onpick: (id: string) => void, onclose: () => void }} */
  let { projects, current, startY, onpick, onclose } = $props();

  // Row height on the wheel, and the finger travel that turns it by one project
  const ROW_PX = 44;
  // Rows shown above and below the chosen one
  const VISIBLE = 3;
  // How far the rim's last rows curve back toward the edge, as a share of the wheel's width
  const CURVE = 0.3;
  // Wheel travel that counts as one notch (see LevelWheel)
  const WHEEL_STEP_PX = 30;
  const DIAL_FADE = { duration: 120 };

  const first = untrack(() => Math.max(0, projects.findIndex((project) => project.id === current)));
  let at = $state(first);
  /** A slide under way: where the finger started, from which row, and whether it has turned the wheel yet. */
  let slide = $state(untrack(() => (startY === null ? null : { y: startY, from: first, moved: false })));
  let wheelTravel = 0;
  // Set once a project is opened (or the dial closed), so the click that ends a slide cannot open a second one while
  // the wheel fades out.
  let done = false;
  /** @type {HTMLElement | undefined} */
  let wheel = $state();

  $effect(() => {
    wheel?.focus({ preventScroll: true });
  });

  /** @param {number} index */
  function pick(index) {
    if (done) return;
    done = true;
    const project = projects[index];
    if (project && project.id !== current) onpick(project.id);
    else onclose();
  }

  /** @param {number} next */
  function turnTo(next) {
    if (next === at) return;
    at = next;
    buzz();
  }

  /** @param {PointerEvent} event */
  function onmove(event) {
    if (!slide) return;
    const next = slideTo(slide.from, event.clientY - slide.y, ROW_PX, projects.length);
    if (next === at) return;
    slide.moved = true;
    turnTo(next);
  }

  function onup() {
    if (!slide) return;
    const moved = slide.moved;
    slide = null;
    // A slide that turned the wheel opens where it stopped; a still press leaves it open (its click picks a row).
    if (moved) pick(at);
  }

  /** A new press on the wheel starts another slide. @param {PointerEvent} event */
  function ondown(event) {
    if (event.button !== 0 || !event.isPrimary) return;
    slide = { y: event.clientY, from: at, moved: false };
  }

  /** @param {KeyboardEvent} event */
  function onkey(event) {
    if (event.key === 'Escape') onclose();
    else if (event.key === 'Enter' || event.key === ' ') pick(at);
    else {
      const next = keyTo(event.key, at, projects.length);
      if (next === null) return;
      turnTo(next);
    }
    event.preventDefault();
  }

  /** @param {WheelEvent} event */
  function onwheel(event) {
    event.preventDefault();
    wheelTravel += event.deltaY;
    while (Math.abs(wheelTravel) >= WHEEL_STEP_PX) {
      const step = Math.sign(wheelTravel);
      wheelTravel -= step * WHEEL_STEP_PX;
      turnTo(Math.min(projects.length - 1, Math.max(0, at + step)));
    }
  }

  /** Click on a row: a slide that turned the wheel already chose, so only a still tap lands here. @param {number} index */
  function onrow(index) {
    pick(index);
  }
</script>

<svelte:window onpointermove={onmove} onpointerup={onup} onpointercancel={() => (slide = null)} />

<div class="fixed inset-0 z-40" transition:fade={DIAL_FADE}>
  <button class="absolute inset-0 cursor-default bg-black/40" aria-label="Close the project dial" tabindex="-1" onclick={onclose}></button>
  <!-- The half wheel: a box rounded into a half circle on its right, so the names sit along its rim -->
  <div bind:this={wheel} role="listbox" tabindex="0" aria-label="Projects" aria-activedescendant="dial-{projects[at]?.id}"
    class="absolute top-1/2 left-0 h-[22rem] w-72 max-w-[85vw] -translate-y-1/2 overflow-hidden rounded-r-[11rem] border-y border-r border-line-strong bg-app shadow-2xl focus:outline-none"
    style="touch-action: none" onkeydown={onkey} onpointerdown={ondown} {onwheel}>
    <!-- The band: the project under it is the one a let go opens -->
    <div class="pointer-events-none absolute inset-x-0 top-1/2 h-11 -translate-y-1/2 border-y border-accent bg-surface-raised" aria-hidden="true"></div>
    {#each projects as project, index (project.id)}
      {@const place = rimPlace(index - at, VISIBLE)}
      {#if place}
        <button id="dial-{project.id}" role="option" aria-selected={index === at} tabindex="-1" onclick={() => onrow(index)}
          class="absolute top-1/2 right-0 flex h-11 w-full origin-right items-center justify-end gap-2 pr-8 pl-4 text-right transition-[transform,opacity] duration-150 ease-out motion-reduce:transition-none"
          style:transform="translate({-place.x * CURVE * 100}%, calc(-50% + {place.y * ROW_PX}px)) scale({place.scale})" style:opacity={place.opacity}>
          {#if project.id === current}<span class="shrink-0 font-mono text-[0.6875rem] text-ink-faint">here</span>{/if}
          <span class="min-w-0 truncate {index === at ? 'text-base font-bold text-ink' : 'text-sm text-ink-muted'}">{project.name}</span>
        </button>
      {/if}
    {/each}
  </div>
</div>
