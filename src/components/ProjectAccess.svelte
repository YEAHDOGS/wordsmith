<script>
  // Project settings: what each agent API key may do in this project (projects.agent_rules, src/lib/agent-access.js).
  // The first row is every key without its own setting; the server enforces all of it (api/lib/permissions.js).
  import { slide } from 'svelte/transition';
  import KeyPermissions from './KeyPermissions.svelte';
  import { AccessSaver } from '../lib/access-saver.svelte.js';
  import { agentKeys } from '../lib/agent-keys.svelte.js';
  import { deniedIn, withRule } from '../lib/agent-access.js';
  import { ALL_KEYS, KEY_PERMISSIONS, PROJECT_PERMISSIONS } from '../lib/models.js';
  import { BOX, HEADING, HINT } from './settings-styles.js';
  import TEXT from './agent-keys.json';

  /** @type {{ project: any }} */
  let { project } = $props();

  const SWAP = { duration: 150 };
  const saver = new AccessSaver('projects');
  // Projects cached on the device before migration 20261224000000 don't have the field yet.
  const rules = $derived(project.agent_rules ?? []);
  const rows = $derived([
    { id: ALL_KEYS, name: TEXT.everyKey, prefix: '', hint: TEXT.everyKeyHint, locked: /** @type {string[]} */ ([]) },
    ...agentKeys.list.map((key) => ({
      id: key.id,
      name: key.name,
      // Keys can share a name; this is how Settings tells them apart too.
      prefix: `${key.prefix}… · `,
      hint: TEXT.follows,
      locked: KEY_PERMISSIONS.filter((permission) => !key[`can_${permission}`]),
    })),
  ]);

  $effect(() => {
    agentKeys.load();
  });

  /** The last switch flipped while changes are being saved, with the key's own rule from before. @type {{ key: string, permission: string, rule: any } | null} */
  let last = null;

  /**
   * Flips one switch, from what the click before left. One switch can move others (Read takes the rest with it), so a
   * second quick click on it puts the key's rule back as it was.
   * @param {string} key @param {string} permission
   */
  function flip(key, permission) {
    if (!saver.saving) last = null;
    saver.save(project.id, (stored) => {
      const now = stored.agent_rules ?? [];
      const undo = last?.key === key && last.permission === permission ? last : null;
      last = undo ? null : { key, permission, rule: now.find((/** @type {any} */ rule) => rule.key === key) };
      if (!undo) return { agent_rules: withRule(now, key, permission, deniedIn(now, key).includes(permission)) };
      return { agent_rules: [...now.filter((/** @type {any} */ rule) => rule.key !== key), ...(undo.rule ? [undo.rule] : [])] };
    });
  }
</script>

<h2 class={HEADING}>{TEXT.projectAccess}</h2>
<p class={HINT}>{TEXT.projectAccessHint}</p>
{#if saver.error || agentKeys.error}<p class="mb-3 text-xs wrap-break-word text-accent" role="alert" transition:slide={SWAP}>{saver.error || agentKeys.error}</p>{/if}
<ul class="divide-y divide-line {BOX}">
  {#each rows as row (row.id)}
    {@const denied = deniedIn(rules, row.id)}
    {@const own = row.id !== ALL_KEYS && rules.some((/** @type {any} */ rule) => rule.key === row.id)}
    <li class="grid gap-2 px-3 py-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,24rem)] sm:items-center" transition:slide={SWAP}>
      <div class="min-w-0">
        <p class="truncate text-sm font-semibold tv:text-lg">{row.name}</p>
        <p class="text-xs text-ink-faint tv:text-base">
          <span class="font-mono">{row.prefix}</span>{#if own}{TEXT.own} · <button type="button" class="spring press underline underline-offset-2 hover:text-accent" aria-label={TEXT.followFor.replace('{name}', row.name)} onclick={() => saver.save(project.id, (stored) => ({ agent_rules: (stored.agent_rules ?? []).filter((/** @type {any} */ rule) => rule.key !== row.id) }))}>{TEXT.follow}</button>{:else}{row.hint}{/if}
        </p>
      </div>
      <KeyPermissions busy={saver.saving} permissions={PROJECT_PERMISSIONS} allowed={PROJECT_PERMISSIONS.filter((permission) => !denied.includes(permission))} locked={row.locked}
        label={TEXT.allowed.replace('{name}', row.name)} onchange={(permission) => flip(row.id, permission)} />
    </li>
  {/each}
</ul>
