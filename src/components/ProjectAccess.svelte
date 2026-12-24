<script>
  // Project settings: what each agent API key may do in this project (projects.agent_rules, src/lib/agent-access.js).
  // The first row is every key without its own setting; the server enforces all of it (api/lib/permissions.js).
  import { slide } from 'svelte/transition';
  import KeyPermissions from './KeyPermissions.svelte';
  import { agentKeys } from '../lib/agent-keys.svelte.js';
  import { deniedIn, withRule } from '../lib/agent-access.js';
  import { store } from '../lib/store.svelte.js';
  import { ALL_KEYS, KEY_PERMISSIONS, MAX_KEYS, PROJECT_PERMISSIONS } from '../lib/models.js';
  import { BOX, HEADING, HINT } from './settings-styles.js';
  import TEXT from './agent-keys.json';

  /** @type {{ project: any }} */
  let { project } = $props();

  const SWAP = { duration: 150 };
  // Projects cached on the device before migration 20261224000000 don't have the field yet.
  const rules = $derived(project.agent_rules ?? []);
  const rows = $derived([
    { id: ALL_KEYS, name: TEXT.everyKey, hint: TEXT.everyKeyHint, locked: /** @type {string[]} */ ([]) },
    ...agentKeys.list.map((key) => ({
      id: key.id,
      name: key.name,
      hint: TEXT.follows,
      locked: KEY_PERMISSIONS.filter((permission) => !key[`can_${permission}`]),
    })),
  ]);

  $effect(() => {
    agentKeys.load();
  });

  /** @param {string} id @param {string} permission @param {boolean} on */
  function change(id, permission, on) {
    // Rules of keys not in the list stay (a key just made on another device), until they'd overfill it (one per key, plus
    // ALL_KEYS): then they are revoked ones.
    const next = withRule(rules, id, permission, on);
    const full = next.length > MAX_KEYS + 1;
    // Which ones are revoked is only known once the list is here; guessing would drop the rules of working keys.
    if (full && !agentKeys.loaded) return void agentKeys.load();
    const agent_rules = full ? next.filter((rule) => rows.some((row) => row.id === rule.key)) : next;
    store.update('projects', project.id, { agent_rules });
  }

  /** Drops a key's own rule. The switches alone can't always: one that is off in Settings can't be turned back on here. @param {string} id */
  function follow(id) {
    store.update('projects', project.id, { agent_rules: rules.filter((/** @type {any} */ rule) => rule.key !== id) });
  }
</script>

<h2 class={HEADING}>{TEXT.projectAccess}</h2>
<p class={HINT}>{TEXT.projectAccessHint}</p>
{#if agentKeys.error}<p class="mb-3 text-xs wrap-break-word text-accent" role="alert" transition:slide={SWAP}>{agentKeys.error}</p>{/if}
<ul class="divide-y divide-line {BOX}">
  {#each rows as row (row.id)}
    {@const denied = deniedIn(rules, row.id)}
    {@const own = row.id !== ALL_KEYS && rules.some((/** @type {any} */ rule) => rule.key === row.id)}
    <li class="grid gap-2 px-3 py-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,24rem)] sm:items-center" transition:slide={SWAP}>
      <div class="min-w-0">
        <p class="truncate text-sm font-semibold tv:text-lg">{row.name}</p>
        <p class="text-xs text-ink-faint tv:text-base">
          {#if own}{TEXT.own} · <button type="button" class="spring press underline underline-offset-2 hover:text-accent" aria-label={TEXT.followFor.replace('{name}', row.name)} onclick={() => follow(row.id)}>{TEXT.follow}</button>{:else}{row.hint}{/if}
        </p>
      </div>
      <KeyPermissions permissions={PROJECT_PERMISSIONS} allowed={PROJECT_PERMISSIONS.filter((permission) => !denied.includes(permission))} locked={row.locked}
        label={TEXT.allowed.replace('{name}', row.name)} onchange={(permission, on) => change(row.id, permission, on)} />
    </li>
  {/each}
</ul>
