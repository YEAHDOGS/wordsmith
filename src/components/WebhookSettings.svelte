<script>
  // Settings card for outgoing webhooks: addresses wordsmith calls when you write a note yourself, so an agent can
  // start at once (api/lib/webhooks.js). After saving, only the host name is shown again; the secret is shown once.
  import Webhook from '@lucide/svelte/icons/webhook';
  import Copy from '@lucide/svelte/icons/copy';
  import { fade, slide } from 'svelte/transition';
  import { api } from '../lib/api.js';
  import { MAX_NAME, MAX_WEBHOOK_URL, WEBHOOK_OK_BELOW as OK_BELOW, WEBHOOK_OK_FROM as OK_FROM } from '../lib/models.js';
  import { ago, fullTime } from '../lib/time.js';
  import { BOX, BUTTON, HEADING, HINT } from './settings-styles.js';
  import TEXT from './webhooks.json';

  const SWAP = { duration: 150 };
  const COPIED_MS = 1600;
  const FIELD = 'min-w-0 border border-line bg-surface px-3 py-2 text-sm text-ink placeholder:text-ink-faint focus:border-accent focus:outline-none';

  /** @type {any[]} */
  let hooks = $state([]);
  let name = $state('');
  let url = $state('');
  let secret = $state('');
  let error = $state('');
  let busy = $state(false);
  let copied = $state(false);

  $effect(() => {
    api('/api/hooks').then((result) => (hooks = result.webhooks)).catch((failure) => (error = failure.message));
  });

  /** @param {SubmitEvent} event */
  async function add(event) {
    event.preventDefault();
    busy = true;
    error = '';
    try {
      const result = await api('/api/hooks', { method: 'POST', body: { name, url } });
      hooks = [result.webhook, ...hooks];
      secret = result.secret;
      name = url = '';
    } catch (failure) {
      error = /** @type {Error} */ (failure).message;
    }
    busy = false;
  }

  /** @param {string} id */
  async function remove(id) {
    error = '';
    try {
      await api(`/api/hooks/${id}`, { method: 'DELETE' });
      hooks = hooks.filter((hook) => hook.id !== id);
    } catch (failure) {
      error = /** @type {Error} */ (failure).message;
    }
  }

  async function copySecret() {
    try {
      await navigator.clipboard.writeText(secret);
      copied = true;
      setTimeout(() => (copied = false), COPIED_MS);
    } catch {
      // No clipboard here (an old WebView): the secret stays on screen to select by hand.
    }
  }

  /** How the last call went, in words. @param {any} hook */
  function lastCall(hook) {
    if (!hook.last_sent_at) return TEXT.never;
    const when = ago(hook.last_sent_at);
    if (hook.last_status >= OK_FROM && hook.last_status < OK_BELOW) return `${TEXT.delivered} ${when}`;
    if (!hook.last_status) return `${TEXT.noAnswer} ${when}`;
    return `${TEXT.refused.replace('{status}', hook.last_status)} ${when}`;
  }
</script>

<h2 class={HEADING}>{TEXT.title}</h2>
<p class={HINT}>{TEXT.hint}</p>
<form class="mb-3 grid gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,2fr)_auto]" onsubmit={add}>
  <input bind:value={name} maxlength={MAX_NAME} placeholder={TEXT.name} aria-label={TEXT.name} class={FIELD} />
  <input bind:value={url} maxlength={MAX_WEBHOOK_URL} type="url" inputmode="url" autocomplete="off" spellcheck="false" placeholder={TEXT.url} aria-label={TEXT.url} class={FIELD} />
  <button class="spring press shrink-0 bg-accent px-4 py-2 text-sm font-semibold text-accent-ink hover:bg-accent-hover disabled:opacity-40" disabled={busy || !name.trim() || !url.trim()}>{TEXT.add}</button>
</form>
{#if secret}
  <div class="mb-3 rounded-ui-sm border border-accent bg-accent-soft p-3" transition:slide={SWAP}>
    <p class="mb-2 text-xs font-semibold">{TEXT.secretOnce}</p>
    <div class="flex flex-wrap items-center gap-2">
      <code class="selectable min-w-0 flex-1 basis-40 font-mono text-xs break-all">{secret}</code>
      <button class="{BUTTON} shrink-0" onclick={copySecret}>
        <Copy class="size-4" />
        <!-- Both labels share one cell so the button never changes width -->
        <span class="grid">
          <span class="col-start-1 row-start-1 transition-opacity duration-150 {copied ? 'opacity-0' : ''}">{TEXT.copy}</span>
          <span class="col-start-1 row-start-1 transition-opacity duration-150 {copied ? '' : 'opacity-0'}" aria-hidden="true">{TEXT.copied}</span>
        </span>
      </button>
    </div>
    <p class="mt-2 text-xs text-ink-muted">{TEXT.signature}</p>
  </div>
{/if}
{#if error}<p class="mb-3 text-xs wrap-break-word text-accent" role="alert" transition:slide={SWAP}>{error}</p>{/if}
<ul class="divide-y divide-line {BOX}">
  {#each hooks as hook (hook.id)}
    <li class="flex items-center gap-3 px-3 py-2" transition:slide={SWAP}>
      <Webhook class="size-4 shrink-0 text-ink-muted" />
      <div class="min-w-0 flex-1">
        <p class="truncate text-sm font-semibold">{hook.name}</p>
        <p class="truncate font-mono text-[0.6875rem] text-ink-faint" title={fullTime(hook.last_sent_at)}>{hook.host} · {lastCall(hook)}</p>
      </div>
      <button class="spring press shrink-0 px-2 py-1 text-xs text-ink-muted hover:text-accent" onclick={() => remove(hook.id)}>{TEXT.remove}</button>
    </li>
  {:else}
    <li class="px-3 py-4 text-center text-xs text-ink-faint" in:fade={SWAP}>{TEXT.none}</li>
  {/each}
</ul>
