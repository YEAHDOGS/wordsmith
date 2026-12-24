<script>
  // Which agent API keys may change this note: any key with Edit access, only the ticked ones, or none (AGENT_ACCESS).
  // The server enforces it (api/lib/permissions.js). The key list is only fetched when choosing among keys.
  import Bot from '@lucide/svelte/icons/bot';
  import Check from '@lucide/svelte/icons/check';
  import { slide } from 'svelte/transition';
  import Segmented from './Segmented.svelte';
  import { agentKeys } from '../lib/agent-keys.svelte.js';
  import { AGENT_ACCESS, MAX_KEYS } from '../lib/models.js';
  import TEXT from './agent-keys.json';

  /** @type {{ note: any, onchange: (patch: Record<string, any>) => void }} */
  let { note, onchange } = $props();

  const SLIDE = { duration: 180 };
  // Notes cached on the device before migration 20261224000000 don't have these fields yet.
  const access = $derived(note.agent_access ?? AGENT_ACCESS[0]);
  const chosen = $derived(note.agent_keys ?? []);

  $effect(() => {
    if (access === 'chosen') agentKeys.load();
  });

  /** Ticks or unticks a key. Ids not in the list stay (a key just made on another device), until they'd overfill it: then they are revoked ones. @param {string} id */
  function toggle(id) {
    const next = chosen.includes(id) ? chosen.filter((/** @type {string} */ key) => key !== id) : [...chosen, id];
    onchange({ agent_keys: next.length > MAX_KEYS ? next.filter((/** @type {string} */ key) => agentKeys.list.some((live) => live.id === key)) : next });
  }
</script>

<section class="flex flex-col gap-1.5" aria-label={TEXT.noteAccess}>
  <h3 class="flex items-center gap-1.5 text-xs text-ink-muted tv:text-base"><Bot class="size-3.5 shrink-0" />{TEXT.noteAccess}</h3>
  <Segmented options={AGENT_ACCESS} value={access} labels={TEXT.access} label={TEXT.noteAccess} onselect={(agent_access) => onchange({ agent_access })} />
  <p class="text-xs text-ink-faint tv:text-base">{TEXT.accessHints[/** @type {keyof typeof TEXT.accessHints} */ (access)]}</p>
  {#if access === 'chosen'}
    <div transition:slide={SLIDE}>
      <ul class="max-h-48 divide-y divide-line overflow-x-hidden overflow-y-auto overscroll-contain border border-line">
        {#each agentKeys.list as key (key.id)}
          {@const ticked = chosen.includes(key.id)}
          <li>
            <button type="button" role="checkbox" aria-checked={ticked} onclick={() => toggle(key.id)}
              class="spring press flex w-full items-center gap-2 px-3 py-2 text-left text-sm hover:bg-surface-raised {ticked ? 'text-ink' : 'text-ink-muted'}">
              <span class="flex size-4 shrink-0 items-center justify-center border {ticked ? 'border-accent bg-accent text-accent-ink' : 'border-line-strong'}" aria-hidden="true">
                <Check class="size-3 transition-[opacity,scale] duration-150 ease-spring {ticked ? '' : 'scale-50 opacity-0'}" />
              </span>
              <span class="min-w-0 flex-1">
                <span class="block truncate">{key.name}</span>
                {#if !key.can_update}<span class="block text-xs text-ink-faint">{TEXT.noEdit}</span>{/if}
              </span>
            </button>
          </li>
        {:else}
          <li class="px-3 py-2 text-xs text-ink-faint" role={agentKeys.error ? 'alert' : null}>{agentKeys.error || (agentKeys.loaded ? TEXT.makeKey : TEXT.loading)}</li>
        {/each}
      </ul>
    </div>
  {/if}
</section>
