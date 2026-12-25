<script>
  // Permission switches for one agent API key (or all of them), side by side in equal columns so nothing moves when one
  // flips; where that would cut a name off, two by two (three: stacked). Used in Settings (what a key may do) and in project settings (what it may do there).
  import Check from '@lucide/svelte/icons/check';
  import TEXT from './agent-keys.json';

  /** @type {{ permissions: readonly string[], allowed: string[], label: string, onchange: (permission: string, on: boolean) => void, locked?: string[], busy?: boolean }} busy: a change is being saved. locked: off because of the key itself, so it can't be switched here */
  let { permissions, allowed, label, onchange, locked = [], busy = false } = $props();

  // The width one switch needs for its longest name, in rem so it follows the UI size.
  const SWITCH_REM = 4.75;
  // auto-fit with a minimum that is either a full row's share or, below the needed width, half a row (or all of it).
  const columns = $derived.by(() => {
    const count = permissions.length;
    const share = `(100% - ${count - 1}px) / ${count}`;
    return `repeat(auto-fit, minmax(clamp(${share}, (${count * SWITCH_REM}rem - 100%) * 999, ${count % 2 ? '100%' : '(100% - 1px) / 2'}), 1fr))`;
  });

  /** Switches clicked here whose change is still being saved: a double click counts once, and only what is shown can be flipped. @type {string[]} */
  let pending = [];
  $effect(() => {
    if (!busy) pending = [];
  });

  /** @param {string} permission @param {boolean} on as shown */
  function flip(permission, on) {
    if (!busy) pending = [];
    if (pending.includes(permission)) return;
    pending.push(permission);
    onchange(permission, !on);
  }
</script>

<div class="grid gap-px border border-line bg-line" style:grid-template-columns={columns} role="group" aria-label={label} aria-busy={busy}>
  {#each permissions as permission (permission)}
    {@const name = /** @type {keyof typeof TEXT.permissions} */ (permission)}
    {@const isLocked = locked.includes(permission)}
    {@const on = !isLocked && allowed.includes(permission)}
    <button type="button" role="switch" aria-checked={on} disabled={isLocked} title={isLocked ? TEXT.offInSettings : TEXT.permissionHints[name]} onclick={() => flip(permission, on)}
      class="spring press flex min-w-0 items-center justify-center gap-1.5 px-1 py-2 text-xs tv:text-base {on ? 'bg-accent-soft font-semibold text-ink' : 'bg-app text-ink-muted'} {isLocked ? 'cursor-not-allowed line-through opacity-60' : on ? '' : 'hover:bg-surface-raised'}">
      <span class="flex size-3.5 shrink-0 items-center justify-center border {on ? 'border-accent bg-accent text-accent-ink' : 'border-line-strong'}" aria-hidden="true">
        <Check class="size-3 transition-[opacity,scale] duration-150 ease-spring {on ? '' : 'scale-50 opacity-0'}" />
      </span>
      <span class="truncate">{TEXT.permissions[name]}</span>
    </button>
  {/each}
</div>
