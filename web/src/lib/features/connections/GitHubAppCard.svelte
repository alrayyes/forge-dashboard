<script lang="ts">
  import { onMount, tick } from "svelte";
  import { CONFIRM_GUARD_MS } from "#lib/confirm-arm.js";
  import ConnectionActions from "./ConnectionActions.svelte";
  import ConnectionButton from "./ConnectionButton.svelte";
  import { type AppReturn, appReturn } from "./create-app.js";
  import GitHubAppCreate from "./GitHubAppCreate.svelte";
  import { returnSearch } from "./return.js";
  import {
    type CardView,
    readGitHubApp,
    removeConfirmation,
    removedNotice,
    removeGitHubApp,
  } from "./github-app.js";

  // The GitHub App section of Settings → Connections (#5341): which app the
  // board uses, removing the one saved in the board, and with none, creating
  // one with GitHub's manifest flow (#5342). It reads its own facts, so Save
  // never touches it, and it reads how GitHub's way back ended.
  let {
    blocked = false,
    onbusy,
    onclaim,
  }: {
    // The page is writing, so nothing may be removed meanwhile.
    blocked?: boolean;
    onbusy?: (busy: boolean) => void;
    // This card is saying what the way back's error means, so the sign-in
    // below must not say it again.
    onclaim?: (claimed: boolean) => void;
  } = $props();

  const GUIDE =
    "https://github.com/alrayyes/forge-dashboard/blob/main/docs/github-app.md";

  let view = $state.raw<CardView | null>(null);
  let readFailed = $state(false);
  let confirming = $state(false);
  let busy = $state(false);
  let error = $state("");
  let done = $state("");
  let armedAt = 0;
  let confirmButton = $state<HTMLButtonElement>();
  let removeButton = $state<HTMLButtonElement>();
  let heading = $state<HTMLElement>();
  let doneLine = $state<HTMLElement>();
  let scope = $state<HTMLElement>();
  let back = $state.raw<AppReturn>({
    message: "",
    webhookNotSet: false,
    claims: false,
  });

  onMount(async () => {
    const read = await readGitHubApp();
    if (read.kind === "signed-out") {
      window.location.href = "/login.html";
      return;
    }
    if (read.kind === "read") {
      view = read.view;
      back = appReturn(
        returnSearch(),
        read.view.app !== null || read.view.unreadable,
      );
      if (back.claims) onclaim?.(true);
    } else readFailed = true;
  });

  // What is removed: the saved app when it can be read, else the one that
  // can't. Either way the server decides what is left.
  const target = $derived(
    view?.unreadable
      ? { name: null, fallback: view.app?.name ?? null }
      : {
          name: view?.app?.name ?? null,
          fallback: view?.app?.remove?.fallback ?? null,
        },
  );
  const removable = $derived(
    view !== null && (view.unreadable || view.app?.remove != null),
  );
  const label = $derived(
    view?.unreadable ? "Remove saved app" : (view?.app?.remove?.label ?? ""),
  );
  const confirmation = $derived(removeConfirmation(target));

  async function open() {
    error = "";
    done = "";
    confirming = true;
    armedAt = Date.now();
    await tick();
    confirmButton?.focus();
  }

  async function cancel() {
    confirming = false;
    await tick();
    removeButton?.focus();
  }

  async function confirm() {
    // The second half of a double click on the button that opened this.
    if (Date.now() - armedAt < CONFIRM_GUARD_MS) return;
    busy = true;
    onbusy?.(true);
    const result = await removeGitHubApp();
    if (result.kind === "signed-out") {
      window.location.href = "/login.html";
      return;
    }
    busy = false;
    confirming = false;
    onbusy?.(false);
    if (result.kind === "failed") {
      error = result.message;
      await tick();
      removeButton?.focus();
      return;
    }
    const was = confirmation.heading;
    view = result.view;
    done = removedNotice(result, was.startsWith("Reset"));
    // The button that asked is gone with the saved app.
    await tick();
    (heading ?? doneLine)?.focus();
  }
</script>

<!-- Escape closes the confirmation it is pressed in, not every open one. -->
<svelte:window
  onkeydown={(e) => {
    if (e.key !== "Escape" || !confirming || busy) return;
    if (scope?.contains(e.target as Node)) cancel();
  }}
/>

{#if view && (view.app || view.unreadable)}
  <div class="github-app" bind:this={scope}>
    <h3 tabindex="-1" bind:this={heading}>GitHub App</h3>

    {#if back.message}
      <p class="problem" role="alert">{back.message}</p>
    {/if}
    {#if back.webhookNotSet}
      <p class="note">
        The app was created and saved, but GitHub's webhook could not be set, so
        instant updates are off. The board still works. Set the webhook in the
        app's settings on GitHub to turn them on.
      </p>
    {/if}

    {#if view.unreadable}
      <p class="problem" role="alert">
        An app is saved here, but this server can't open it. Its encryption key
        is missing, or is not the one it was saved with. Set the key it was
        saved with, or remove the saved app.
        {#if view.app}
          Until then the board uses {view.app.name}.
        {:else}
          Until then the board has no GitHub App.
        {/if}
      </p>
    {/if}

    {#if view.app}
      <p class="connection-status app-name">
        <strong>{view.app.name}</strong>
        {#if view.app.source === "saved"}
          <span class="badge">Saved here</span>
        {:else if view.app.source === "server"}
          <span class="badge">From the server's configuration</span>
        {/if}
      </p>
      {#if view.app.settingsUrl}
        <p>
          <a
            href={view.app.settingsUrl}
            target="_blank"
            rel="noopener noreferrer"
          >
            App settings on GitHub (opens in a new tab)
          </a>
        </p>
      {/if}
      <p>
        <a href={GUIDE} target="_blank" rel="noopener noreferrer">
          Setup guide (opens in a new tab)
        </a>
      </p>
    {/if}

    {#if confirming}
      <div class="confirmation" id="github-app-remove-text">
        <h4>{confirmation.heading}</h4>
        {#each confirmation.paragraphs as paragraph (paragraph)}
          <p>{paragraph}</p>
        {/each}
      </div>
    {/if}

    {#if removable}
      <ConnectionActions stacked={confirming}>
        {#if confirming}
          <ConnectionButton
            variant="warning"
            label={confirmation.confirm}
            busyLabel={confirmation.busy}
            describedby="github-app-remove-text"
            {busy}
            keepFocus
            disabled={blocked && !busy}
            bind:element={confirmButton}
            onclick={confirm}
          />
          <ConnectionButton
            label="Cancel"
            busyLabel="Cancel"
            name={`Cancel: ${confirmation.heading}`}
            disabled={busy}
            onclick={cancel}
          />
        {:else}
          <ConnectionButton
            {label}
            busyLabel={label}
            disabled={blocked}
            bind:element={removeButton}
            onclick={open}
          />
        {/if}
      </ConnectionActions>
      {#if !confirming && view.app?.remove?.fallback}
        <p class="default-note">
          Default: {view.app.remove.fallback}, from the server's configuration.
        </p>
      {/if}
    {/if}

    {#if error}
      <p
        class="problem"
        role="alert"
        tabindex="-1"
        {@attach (el) => el.focus()}
      >
        {error}
      </p>
    {/if}
    <p class="done" aria-live="polite">{done}</p>
    <p class="save-note">
      The Save button saves the token fields below, not the GitHub App.
    </p>
  </div>
{:else if view}
  <div class="github-app" bind:this={scope}>
    <h3 tabindex="-1" bind:this={heading}>GitHub App</h3>
    {#if back.message}
      <p class="problem" role="alert">{back.message}</p>
    {/if}
    {#if view.canSave}
      <GitHubAppCreate publicAddress={view.publicAddress} {onbusy} />
    {:else}
      <p>
        This board can't keep an app's secrets, because it has no encryption
        key, so it can't create or save a GitHub App. Set one in the server's
        configuration, then reload this page.
      </p>
    {/if}
    <p class="done" aria-live="polite" tabindex="-1" bind:this={doneLine}>
      {done}
    </p>
  </div>
{:else if readFailed}
  <p class="github-app read-failed">
    Which GitHub App the board uses could not be read just now. Reload the page
    to try again.
  </p>
{:else}
  <!-- Here from the start, so that what it says once removed is announced. It
     is not role=status: the Connections cards' own status lines come first. -->
  <p class="done" aria-live="polite" tabindex="-1" bind:this={doneLine}>
    {done}
  </p>
{/if}

<style>
  h3 {
    margin: 0 0 8px;
    font-size: 0.9375rem;
  }
  h4 {
    margin: 0 0 8px;
    font-size: 0.875rem;
    color: var(--ink);
  }
  h3:focus {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
  }
  .badge {
    font-size: 0.75rem;
    font-weight: 600;
    padding: 2px 8px;
    margin-left: 6px;
    border-radius: 999px;
    border: 1px solid var(--border-strong);
    color: var(--ink-2);
  }
  .confirmation {
    margin-top: 12px;
    padding: 12px;
    border: 1px solid var(--border-strong);
    border-radius: 8px;
  }
  /* Inside the GitHub sign-in's .connection block, so it takes that block's
     font and text rules; only the divider below it is its own. */
  .github-app {
    border-bottom: 1px solid var(--border);
    padding-bottom: 16px;
    margin-bottom: 16px;
  }
  .done:empty {
    margin: 0;
  }
  @media (width <= 760px) {
    a {
      display: inline-flex;
      align-items: center;
      min-height: var(--tap);
    }
  }
</style>
