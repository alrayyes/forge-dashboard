<script lang="ts">
  import { onMount, tick } from "svelte";
  import { CONFIRM_GUARD_MS } from "#lib/confirm-arm.js";
  import ConnectionActions from "./ConnectionActions.svelte";
  import ConnectionButton from "./ConnectionButton.svelte";
  import {
    type AppField,
    type AppFields,
    appFormProblems,
    type CardView,
    readGitHubApp,
    removeConfirmation,
    removedNotice,
    removeGitHubApp,
    savedNotice,
    saveGitHubApp,
  } from "./github-app.js";

  // The GitHub App section of Settings → Connections (#5341): which app the
  // board uses, removing the one saved in the board, and, with none, entering
  // one the owner already has (#5338). It reads and writes its own facts, so
  // the page's Save never touches it. It sits inside the page's form, so its
  // fields are not a form of their own and Enter is handled here.
  let {
    blocked = false,
    onbusy,
  }: {
    // The page is writing, so nothing may be removed meanwhile.
    blocked?: boolean;
    onbusy?: (busy: boolean) => void;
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

  onMount(async () => {
    const read = await readGitHubApp();
    if (read.kind === "signed-out") {
      window.location.href = "/login.html";
      return;
    }
    if (read.kind === "read") view = read.view;
    else readFailed = true;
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

  // The form for an app entered by hand. The secrets are write-only: they
  // are cleared once saved and never come back from the server.
  const empty = (): AppFields => ({
    appId: "",
    clientId: "",
    clientSecret: "",
    privateKey: "",
  });
  let fields = $state<AppFields>(empty());
  let fieldErrors = $state<Partial<Record<AppField, string>>>({});
  let saving = $state(false);
  let formError = $state("");
  const inputs: Partial<Record<AppField, HTMLElement>> = {};
  const FIELD_ORDER: AppField[] = [
    "appId",
    "clientId",
    "clientSecret",
    "privateKey",
  ];

  const describedby = (name: AppField, hint?: string) =>
    [hint, fieldErrors[name] ? `github-app-${name}-error` : ""]
      .filter(Boolean)
      .join(" ") || undefined;

  async function focusFirstInvalid() {
    await tick();
    const first = FIELD_ORDER.find((name) => fieldErrors[name]);
    if (first) inputs[first]?.focus();
  }

  async function save() {
    if (saving || blocked) return;
    formError = "";
    fieldErrors = appFormProblems(fields);
    if (Object.keys(fieldErrors).length > 0) {
      await focusFirstInvalid();
      return;
    }
    saving = true;
    onbusy?.(true);
    const result = await saveGitHubApp(fields);
    if (result.kind === "signed-out") {
      window.location.href = "/login.html";
      return;
    }
    saving = false;
    onbusy?.(false);
    if (result.kind === "saved") {
      fields = empty();
      view = result.view;
      error = "";
      done = savedNotice(result.view.app?.name ?? "the app", result);
      // The form is gone with the need for it.
      await tick();
      heading?.focus();
      return;
    }
    done = "";
    if (result.kind === "invalid" && result.field) {
      fieldErrors = { [result.field]: result.message };
      await focusFirstInvalid();
      return;
    }
    formError = result.message;
  }

  function onkeydown(e: KeyboardEvent) {
    if (e.key !== "Enter" || e.isComposing) return;
    // Not the page's form, and not a new line in the key.
    if ((e.target as HTMLElement).tagName === "TEXTAREA") return;
    e.preventDefault();
    save();
  }

  function edited(name: AppField) {
    if (!fieldErrors[name]) return;
    const { [name]: _gone, ...rest } = fieldErrors;
    fieldErrors = rest;
  }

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

{#snippet input(
  name: AppField,
  label: string,
  hint: string,
  kind: "text" | "password" | "area",
)}
  <div class="field">
    <label for={`github-app-${name}`}>{label}</label>
    {#if kind === "area"}
      <textarea
        id={`github-app-${name}`}
        class="masked"
        rows="4"
        autocomplete="off"
        autocapitalize="off"
        spellcheck="false"
        aria-invalid={fieldErrors[name] ? "true" : undefined}
        aria-describedby={describedby(name, `github-app-${name}-hint`)}
        bind:value={fields[name]}
        bind:this={inputs[name]}
        oninput={() => edited(name)}
        {onkeydown}></textarea>
    {:else}
      <input
        id={`github-app-${name}`}
        type={kind}
        inputmode={name === "appId" ? "numeric" : undefined}
        autocomplete="off"
        autocapitalize="off"
        spellcheck="false"
        aria-invalid={fieldErrors[name] ? "true" : undefined}
        aria-describedby={describedby(name, `github-app-${name}-hint`)}
        bind:value={fields[name]}
        bind:this={inputs[name]}
        oninput={() => edited(name)}
        {onkeydown}
      />
    {/if}
    <p class="field-hint" id={`github-app-${name}-hint`}>{hint}</p>
    {#if fieldErrors[name]}
      <p class="pattern-error" id={`github-app-${name}-error`}>
        {fieldErrors[name]}
      </p>
    {/if}
  </div>
{/snippet}

{#snippet form()}
  <div class="app-form" role="group" aria-labelledby="github-app-form-title">
    <h4 id="github-app-form-title">Use a GitHub App you already have</h4>
    {@render input(
      "appId",
      "App ID",
      "The number at the top of the app's settings page on GitHub.",
      "text",
    )}
    {@render input(
      "clientId",
      "Client ID",
      "Not the App ID. It looks like Iv1.abc123.",
      "text",
    )}
    {@render input(
      "clientSecret",
      "Client secret",
      "Stored encrypted and never shown again. GitHub can't check it, so a wrong one only shows when you sign in.",
      "password",
    )}
    {@render input(
      "privateKey",
      "Private key",
      "Paste the whole text of the .pem file. Stored encrypted and never shown again.",
      "area",
    )}
    {#if formError}
      <p
        class="problem"
        role="alert"
        tabindex="-1"
        {@attach (el) => el.focus()}
      >
        {formError}
      </p>
    {/if}
    <ConnectionActions>
      <ConnectionButton
        variant="primary"
        label="Save GitHub App"
        busyLabel="Saving…"
        busy={saving}
        keepFocus
        disabled={blocked && !saving}
        onclick={save}
      />
    </ConnectionActions>
  </div>
{/snippet}

<!-- Escape closes the confirmation it is pressed in, not every open one. -->
<svelte:window
  onkeydown={(e) => {
    if (e.key !== "Escape" || !confirming || busy) return;
    if (scope?.contains(e.target as Node)) cancel();
  }}
/>

{#if view}
  <div class="connection github-app" bind:this={scope}>
    <h3 tabindex="-1" bind:this={heading}>GitHub App</h3>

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

    {#if !view.app && !view.unreadable}
      <p>
        No GitHub App is set up. If you already have one on GitHub, enter its
        details here.
        <a href={GUIDE} target="_blank" rel="noopener noreferrer">
          Setup guide (opens in a new tab)
        </a>
      </p>
      {#if view.canSave}
        {@render form()}
      {:else}
        <p class="problem" role="alert">
          This server has no encryption key, so the app's secrets can't be
          stored. Nothing can be entered here until it has one.
        </p>
      {/if}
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
{:else if readFailed}
  <p class="connection read-failed">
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
  .app-form {
    margin-top: 12px;
  }
  textarea {
    width: 100%;
    font-family: "IBM Plex Mono", ui-monospace, monospace;
    font-size: 0.84375rem;
    padding: 9px 11px;
    border-radius: 8px;
    border: 1px solid var(--control-border);
    background: var(--surface-sunken);
    color: var(--ink);
    resize: vertical;
  }
  textarea[aria-invalid="true"] {
    border-color: var(--critical);
  }
  /* A key is several lines, so it is a textarea, but it is as secret as a
     password: shown as dots wherever the browser can. */
  .masked {
    -webkit-text-security: disc;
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
