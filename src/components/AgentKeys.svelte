<script>
  // Settings: the agent API keys. Make one, choose what each may do (KeyPermissions) and the color of the notes it
  // creates, or revoke it.
  import KeyRound from '@lucide/svelte/icons/key-round';
  import { fade, slide } from 'svelte/transition';
  import KeyPermissions from './KeyPermissions.svelte';
  import { agentKeys } from '../lib/agent-keys.svelte.js';
  import { COLORS, KEY_PERMISSIONS, MAX_NAME, NEW_KEY_PERMISSIONS } from '../lib/models.js';
  import { DOT_BG, DOT_TEXT } from '../lib/colors.js';
  import { ago, fullTime } from '../lib/time.js';
  import { BOX, HEADING, HINT } from './settings-styles.js';
  import TEXT from './agent-keys.json';

  /** @type {{ copyButton: import('svelte').Snippet<[string, string]> }} copyButton: Settings' own (key, text) */
  let { copyButton } = $props();

  const SWAP = { duration: 150 };

  // The key whose color dots are open, if any.
  let pickingColor = $state('');
  let name = $state('');
  let secret = $state('');
  let creating = $state(false);
  /** @type {Record<string, boolean>} */
  let permissions = $state({ ...NEW_KEY_PERMISSIONS });

  /** The permissions switched on, from can_* fields. @param {Record<string, any>} fields */
  const allowedOf = (fields) => KEY_PERMISSIONS.filter((permission) => fields[`can_${permission}`]);

  $effect(() => {
    agentKeys.load();
  });

  /** @param {SubmitEvent} event */
  async function create(event) {
    event.preventDefault();
    if (creating) return;
    creating = true;
    const made = await agentKeys.create({ name, ...permissions });
    creating = false;
    if (!made) return;
    secret = made;
    name = '';
    permissions = { ...NEW_KEY_PERMISSIONS };
  }

  /** @param {any} key @param {string} color */
  function setColor(key, color) {
    pickingColor = '';
    agentKeys.update(key.id, { color });
  }
</script>

<h2 class={HEADING}>{TEXT.tokens}</h2>
<p class={HINT}>{TEXT.tokensHint}</p>
<form class="mb-3 flex flex-col gap-2" onsubmit={create}>
  <div class="flex gap-2">
    <input bind:value={name} maxlength={MAX_NAME} placeholder={TEXT.tokenName} aria-label={TEXT.tokenName}
      class="min-w-0 flex-1 border border-line bg-surface px-3 py-2 text-sm text-ink placeholder:text-ink-faint focus:border-accent focus:outline-none" />
    <button class="spring press shrink-0 bg-accent px-4 text-sm font-semibold text-accent-ink hover:bg-accent-hover disabled:opacity-40" disabled={!name.trim() || creating}>{TEXT.create}</button>
  </div>
  <KeyPermissions permissions={KEY_PERMISSIONS} allowed={allowedOf(permissions)} label={TEXT.newKey} onchange={(permission, on) => (permissions[`can_${permission}`] = on)} />
  <dl class="grid grid-cols-[auto_minmax(0,1fr)] gap-x-2 gap-y-0.5 text-xs text-ink-faint tv:text-base">
    {#each KEY_PERMISSIONS as permission (permission)}
      <dt class="font-semibold text-ink-muted">{TEXT.permissions[permission]}</dt><dd>{TEXT.permissionHints[permission]}</dd>
    {/each}
  </dl>
</form>
{#if secret}
  <div class="mb-3 rounded-ui-sm border border-accent bg-accent-soft p-3" transition:slide={SWAP}>
    <p class="mb-2 text-xs font-semibold">{TEXT.secretOnce}</p>
    <div class="flex flex-wrap items-center gap-2">
      <code class="selectable min-w-0 flex-1 basis-40 font-mono text-xs break-all">{secret}</code>
      {@render copyButton('secret', secret)}
    </div>
  </div>
{/if}
{#if agentKeys.error}<p class="mb-3 text-xs wrap-break-word text-accent" role="alert" transition:slide={SWAP}>{agentKeys.error}</p>{/if}
<!-- The list is absolutely positioned so it never grows the row: the Account card sets the height, the list scrolls inside it -->
<div class="relative min-h-72 flex-1">
  <ul class="absolute inset-0 divide-y divide-line overflow-x-hidden overflow-y-auto overscroll-contain {BOX}">
    {#each agentKeys.list as key (key.id)}
      {@const colorLabel = TEXT.tokenColor.replace('{name}', key.name)}
      <li class="px-3 py-2" transition:slide={SWAP}>
        <div class="flex items-center gap-3">
          <button class="spring press -m-1 shrink-0 p-1 {DOT_TEXT[key.color] || DOT_TEXT.default}" aria-expanded={pickingColor === key.id}
            aria-label={colorLabel} title={colorLabel} onclick={() => (pickingColor = pickingColor === key.id ? '' : key.id)}><KeyRound class="size-4" /></button>
          <div class="min-w-0 flex-1">
            <p class="truncate text-sm font-semibold">{key.name}</p>
            <p class="truncate font-mono text-[0.6875rem] text-ink-faint" title={fullTime(key.last_used_at)}>{key.prefix}… · {key.last_used_at ? `${TEXT.lastUsed} ${ago(key.last_used_at)}` : TEXT.never}</p>
          </div>
          <button class="spring press shrink-0 px-2 py-1 text-xs text-ink-muted hover:text-accent" onclick={() => agentKeys.revoke(key.id)}>{TEXT.revoke}</button>
        </div>
        {#if pickingColor === key.id}
          <div class="flex flex-wrap gap-2 pt-2 pl-7" role="group" aria-label={colorLabel} transition:slide={SWAP}>
            {#each COLORS as color (color)}
              <button class="spring press size-5 rounded-full {DOT_BG[color]} {key.color === color ? 'ring-2 ring-accent ring-offset-2 ring-offset-surface' : 'hover:scale-110'}"
                aria-label={color} aria-pressed={key.color === color} title={color} onclick={() => setColor(key, color)}></button>
            {/each}
          </div>
        {/if}
        <div class="pt-2"><KeyPermissions busy={agentKeys.saving} permissions={KEY_PERMISSIONS} allowed={allowedOf(key)} label={TEXT.allowed.replace('{name}', key.name)} onchange={(permission, on) => agentKeys.update(key.id, { [`can_${permission}`]: on })} /></div>
      </li>
    {:else}
      {#if agentKeys.loaded || !agentKeys.error}<li class="px-3 py-4 text-center text-xs text-ink-faint" in:fade={SWAP}>{agentKeys.loaded ? TEXT.noTokens : TEXT.loading}</li>{/if}
    {/each}
  </ul>
</div>
