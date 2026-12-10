<script>
  // Sign-in screen, plus the two browser-side steps of a native-app login (confirm code, done).
  // Layout: a centered "wormhole" hero on a vertical spine, with the four steps of the agent loop strung along it.
  // The wordmark is three grid cells ("word" | "s" | "mith") so the "s" sits on the spine whatever the font or width.
  // The tagline gets the same treatment: two cells that meet on the spine, set in the equal-width font.
  import { fade, fly } from 'svelte/transition';
  import logo from '../assets/dogs-logo-cropped.png';
  import madeByDogs from '../assets/made-by-dogs-small.png';
  import FlaskConical from '@lucide/svelte/icons/flask-conical';
  import ProviderIcon from './ProviderIcon.svelte';
  import { IS_NATIVE } from '../lib/api.js';
  import { auth } from '../lib/auth.svelte.js';
  import { MAX_PASSWORD_LENGTH, PROVIDERS } from '../lib/models.js';
  import { PRIVACY_PATH, privacy } from './privacy-route.svelte.js';
  import TEXT from './login.json';

  /** @type {{ notice?: { kind: 'device_confirm' | 'device_done', device?: string, provider?: string, code?: string } | null, message?: string }} */
  let { notice = null, message = '' } = $props();

  const WEAREDOGS_URL = 'https://wearedogs.net';
  const DOGS_URL = 'https://dogs.red';
  const REPO_URL = 'https://github.com/YEAHDOGS/wordsmith';
  const STEP_STAGGER_MS = 90;
  // Always on the landing page, in this order, even before their credentials exist on a server; other providers only once configured.
  const FEATURED_PROVIDERS = ['google', 'github'];
  const BUTTON_CLASS =
    'spring press flex w-full items-center justify-center gap-3 border border-line-strong bg-surface px-5 py-3.5 short:py-2.5 text-fluid-sm font-semibold text-ink hover:border-accent hover:bg-surface-raised disabled:opacity-50';
  const INPUT_CLASS =
    'bg-surface px-5 py-3.5 short:py-2.5 text-center text-fluid-sm text-ink placeholder:text-ink-faint focus:outline-none focus-visible:bg-surface-raised';

  // The tagline splits in its middle: with an even count of characters the halves meet on the spine ("Speak yo" |
  // "ur truth"), with an odd count the middle character sits on it.
  const TAGLINE_MIDDLE = TEXT.tagline.length / 2;
  const TAGLINE = [TEXT.tagline.slice(0, Math.floor(TAGLINE_MIDDLE)), TEXT.tagline.slice(Math.floor(TAGLINE_MIDDLE), Math.ceil(TAGLINE_MIDDLE)), TEXT.tagline.slice(Math.ceil(TAGLINE_MIDDLE))];

  let busy = $state('');
  let password = $state('');
  // Private beta: only needed to create an account. The app's WebView can't pass it to the system browser, so native
  // logins enter it on the browser's confirmation screen instead.
  let betaPassword = $state('');
  // Set once the server accepted betaPassword, so a second provider click doesn't spend another guess.
  let betaAccepted = $state(false);
  const showBeta = $derived(auth.signupLocked && !IS_NATIVE);
  // Start-up may have trusted a cached user and skipped the session request; the sign-in buttons need its provider list.
  $effect(() => {
    if (!auth.sessionFetched) auth.load();
  });
  const available = $derived(PROVIDERS.filter((provider) => auth.providers.includes(provider)));
  const shown = $derived([...FEATURED_PROVIDERS, ...available.filter((provider) => !FEATURED_PROVIDERS.includes(provider))]);
  const confirmHref = $derived(
    notice?.kind === 'device_confirm' ? `/api/auth/${notice.provider}/start?device=${encodeURIComponent(notice.device || '')}&confirm=1` : '',
  );

  /** @param {SubmitEvent} event */
  async function unlockPreview(event) {
    event.preventDefault();
    if (!password) return;
    busy = 'preview';
    await auth.previewSignIn(password);
    password = '';
    busy = '';
  }

  /** Sends the beta password, if one was typed and not yet accepted, before the OAuth redirect. */
  async function unlockBeta() {
    if (!betaPassword || betaAccepted) return true;
    betaAccepted = await auth.unlockSignup(betaPassword);
    return betaAccepted;
  }

  /** Enter in the beta field on the sign-in screen: check it now, then the user picks a provider. @param {SubmitEvent} event */
  async function submitBeta(event) {
    event.preventDefault();
    if (busy) return;
    busy = 'beta';
    await unlockBeta();
    busy = '';
  }

  /** @param {string} provider */
  async function signIn(provider) {
    const name = TEXT.providers[/** @type {keyof typeof TEXT.providers} */ (provider)];
    if (!available.includes(provider)) {
      auth.error = TEXT.notSetUp.replace('{provider}', name);
      return;
    }
    busy = provider;
    if (await unlockBeta()) await auth.signIn(provider);
    busy = '';
  }

  /** @param {SubmitEvent} event */
  async function confirmDevice(event) {
    event.preventDefault();
    if (busy) return;
    busy = 'confirm';
    if (await unlockBeta()) location.href = confirmHref;
    else busy = '';
  }
</script>

<!-- The beta password field, on the sign-in screen and on the native-login confirmation screen -->
{#snippet betaInput(/** @type {string} */ extraClass)}
  <input type="password" bind:value={betaPassword} oninput={() => (betaAccepted = false)} autocomplete="off" maxlength={MAX_PASSWORD_LENGTH}
    placeholder={TEXT.betaLabel} aria-label={TEXT.betaLabel} class="{INPUT_CLASS} {extraClass}" />
{/snippet}

<main class="relative flex h-full w-full flex-col overflow-hidden bg-app text-ink">
  <!-- The spine: one continuous 1px line the whole page hangs from -->
  <div class="spine-line pointer-events-none absolute inset-y-0 left-1/2 w-px bg-line" aria-hidden="true"></div>

  <header class="relative z-10 flex items-center justify-between border-b border-line bg-app px-4 py-3 short:py-2 sm:px-8">
    <!-- Same box as the old wrapper div, so the branding doesn't shift; the icon sits before "wordsmith" for the same reason -->
    <a href={DOGS_URL} target="_blank" rel="noopener noreferrer" class="group flex items-center gap-2.5" aria-label="DOGS (dogs.red)">
      <img src={logo} alt="DOGS logo" class="size-8 short:size-6 object-contain spring group-hover:rotate-12" />
      <span class="spring text-fluid-base font-bold tracking-[0.2em] group-hover:text-accent">DOGS</span>
    </a>
    <a href={REPO_URL} target="_blank" rel="noopener noreferrer" class="spring flex items-center gap-1.5 text-ink-faint hover:text-ink" aria-label="wordsmith on GitHub">
      <ProviderIcon provider="github" class="size-3.5 spring group-hover:rotate-0" />
      <span class="font-mono text-xs">wordsmith</span>
    </a>
  </header>

  <!-- Everything keeps its full height: when it doesn't all fit (a small phone, the keyboard open, a big system font)
       the column scrolls, and safe centering keeps its top reachable instead of pushing it off the screen. -->
  <!-- A scrollbar, when one appears, takes the same room on both edges, so the column stays centered on the spine. -->
  <section class="relative z-10 mx-auto flex min-h-0 w-full max-w-md flex-1 flex-col items-stretch justify-center-safe gap-6 short:gap-3 overflow-y-auto overscroll-contain px-4 py-6 short:py-2 tv:max-w-2xl *:shrink-0 [scrollbar-gutter:stable_both-edges]">
    <div class="relative overflow-hidden bg-app py-2 text-center sweep" in:fade={{ duration: 400 }}>
      <!-- "word" ends at the center line, "s" is its own centered cell, "mith" starts there. The side tracks are
           minmax(0, 1fr), never min-content, so they stay equal and the s stays put even where a word is wider than its half. The "s" keeps no letter-spacing
           so its box is just the glyph; "mith" takes that spacing as a margin so the gaps on both sides of the s match. -->
      <h1 class="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] text-fluid-display tv:text-display-tv font-black leading-none tracking-tight">
        <span class="sr-only">wordsmith</span>
        <span class="justify-self-end" aria-hidden="true">word</span><span class="tracking-normal text-accent" aria-hidden="true">s</span><span class="justify-self-start ml-(--tracking-tight) text-accent" aria-hidden="true">mith</span>
      </h1>
      <!-- The tagline, like the wordmark: cells that meet on the spine, so it is centered on the s whatever the font.
           It is set in the equal-width font, so every letter takes the same room and the gaps between them match (the
           o and u of "your" sit either side of the spine, the same distance from it). Same size and line height as
           before, so nothing above or below it moves. -->
      <p class="mt-3 short:mt-1 grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] font-mono text-fluid-base whitespace-pre text-ink-muted">
        <span class="sr-only">{TEXT.tagline}</span>
        <span class="justify-self-end" aria-hidden="true">{TAGLINE[0]}</span><span aria-hidden="true">{TAGLINE[1]}</span><span class="justify-self-start" aria-hidden="true">{TAGLINE[2]}</span>
      </p>
    </div>

    {#if notice?.kind === 'device_confirm'}
      <div class="border border-line bg-surface p-5 text-center" in:fly={{ y: 12, duration: 300 }}>
        <h2 class="text-fluid-lg font-bold">{TEXT.confirmTitle}</h2>
        <p class="selectable my-4 font-mono text-fluid-xl tracking-[0.4em] text-accent">{notice.code}</p>
        <p class="mb-5 text-fluid-sm text-ink-muted">{TEXT.confirmBody}</p>
        <form class="flex flex-col gap-px" onsubmit={confirmDevice}>
          {#if showBeta}{@render betaInput('border border-line')}{/if}
          <button type="submit" class="{BUTTON_CLASS} border-accent" disabled={Boolean(busy)}>
            <ProviderIcon provider={notice.provider || ''} />
            {TEXT.confirmButton}
          </button>
        </form>
      </div>
    {:else if notice?.kind === 'device_done'}
      <div class="border border-complete bg-complete-soft p-5 text-center" in:fly={{ y: 12, duration: 300 }}>
        <h2 class="text-fluid-lg font-bold text-complete">{TEXT.doneTitle}</h2>
        <p class="mt-2 text-fluid-sm text-ink-muted">{TEXT.doneBody}</p>
      </div>
    {:else if auth.device}
      <div class="border border-line bg-surface p-5 text-center" in:fly={{ y: 12, duration: 300 }}>
        <h2 class="text-fluid-lg font-bold">{TEXT.deviceTitle}</h2>
        <p class="selectable my-4 font-mono text-fluid-xl tracking-[0.4em] text-accent">{auth.device.code}</p>
        <p class="mb-5 text-fluid-sm text-ink-muted">{TEXT.deviceBody}</p>
        <button class={BUTTON_CLASS} onclick={() => auth.cancelDevice()}>{TEXT.cancel}</button>
      </div>
    {:else}
      <ol class="short:hidden grid grid-cols-2 gap-px border border-line bg-line text-fluid-sm">
        {#each TEXT.steps as step, index (step)}
          <li class="flex items-center gap-2 bg-app px-3 py-2.5" in:fly={{ y: 8, delay: index * STEP_STAGGER_MS, duration: 300 }}>
            <span class="font-mono text-xs text-accent">0{index + 1}</span>
            <span class="text-ink-muted">{step}</span>
          </li>
        {/each}
      </ol>

      {#if auth.previewLogin}
        <form class="flex flex-col gap-px border border-line bg-line" onsubmit={unlockPreview} in:fly={{ y: 8, delay: 200, duration: 300 }}>
          <input type="password" bind:value={password} autocomplete="current-password" maxlength={MAX_PASSWORD_LENGTH} placeholder={TEXT.previewLabel} aria-label={TEXT.previewLabel}
            class={INPUT_CLASS} />
          <button type="submit" class={BUTTON_CLASS} disabled={Boolean(busy) || !password}>{TEXT.previewButton}</button>
        </form>
        <p class="short:hidden text-center text-fluid-sm text-ink-muted">{TEXT.previewHint}</p>
      {/if}
      <div class="flex flex-col gap-px border border-line bg-line">
        {#if showBeta}
          <form class="flex" onsubmit={submitBeta} in:fly={{ y: 8, delay: 150, duration: 300 }}>
            {@render betaInput('w-full')}
          </form>
          {#if betaAccepted}
            <p role="status" class="bg-complete-soft px-5 py-2 text-center text-fluid-sm text-complete" in:fade>{TEXT.betaAccepted}</p>
          {/if}
        {/if}
        {#each shown as provider, index (provider)}
          <button class={BUTTON_CLASS} disabled={Boolean(busy)} onclick={() => signIn(provider)} in:fly={{ y: 8, delay: 200 + index * STEP_STAGGER_MS, duration: 300 }}>
            <ProviderIcon {provider} />
            {TEXT.continue} {TEXT.providers[/** @type {keyof typeof TEXT.providers} */ (provider)]}
          </button>
        {/each}
        <button class="{BUTTON_CLASS} border-accent" disabled={Boolean(busy)} onclick={() => auth.startDemo()}
          in:fly={{ y: 8, delay: 200 + shown.length * STEP_STAGGER_MS, duration: 300 }}>
          <FlaskConical class="size-5 text-accent" />
          {TEXT.demo}
        </button>
        {#if auth.devLogin}
          <button class="{BUTTON_CLASS} border-dashed font-mono text-ink-muted" onclick={() => auth.devSignIn()}>{TEXT.dev}</button>
        {/if}
      </div>
      <!-- <p class="short:hidden -mt-4 text-center text-xs text-ink-faint">{TEXT.demoHint}</p> -->
      {#if !available.length && !auth.devLogin && !auth.previewLogin}
        <p class="text-center text-fluid-sm text-ink-muted">{TEXT.none}</p>
      {/if}
      <!-- The free trial is explained in the guided tour and metered in Settings, not here -->
      <p class="short:hidden text-center text-fluid-sm leading-relaxed text-ink-muted">{TEXT.pitch}</p>
    {/if}

    <!-- A fresh error beats the one the redirect brought; an accepted beta password answers the redirect's -->
    {#if auth.error || (message && !betaAccepted)}
      <p role="alert" class="border border-accent bg-accent-soft px-4 py-2 text-center text-fluid-sm text-ink" transition:fade>{auth.error || message}</p>
    {/if}
  </section>

  <footer class="relative z-10 flex items-center justify-between border-t border-line bg-app px-4 py-2 sm:px-8">
    <span class="flex items-center gap-3 text-xs tracking-wider text-ink-faint">
      &copy; {new Date().getFullYear()} DOGS.
      <a href={PRIVACY_PATH} class="spring underline-offset-4 hover:text-accent hover:underline" onclick={(event) => privacy.show(event)}>{TEXT.privacy}</a>
    </span>
    <a href={WEAREDOGS_URL} target="_blank" rel="noopener noreferrer" class="spring opacity-70 hover:opacity-100">
      <img src={madeByDogs} alt={TEXT.madeBy} width="480" height="159" class="h-6 w-auto short:h-5 tv:h-10" />
    </a>
  </footer>
</main>
