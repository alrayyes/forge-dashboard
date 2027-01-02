<script lang="ts">
  import { onMount, tick } from "svelte";
  import LoadingRows from "#lib/ui/LoadingRows.svelte";
  import { CONFIRM_GUARD_MS } from "#lib/data/confirm-arm.js";
  import ConnectionActions from "./ConnectionActions.svelte";
  import ConnectionButton from "./ConnectionButton.svelte";
  import { type AppReturn, appReturn } from "./create-app.js";
  import GitHubAppCreate from "./GitHubAppCreate.svelte";
  import GitHubAppReplace from "./GitHubAppReplace.svelte";
  import GitHubAppReplaceNote from "./GitHubAppReplaceNote.svelte";
  import GitHubAppSteps from "./GitHubAppSteps.svelte";
  import { readPemFile } from "./pem-file.js";
  import PermissionRows from "./PermissionRows.svelte";
  import PermissionSteps from "./PermissionSteps.svelte";
  import GitHubAppInstallations from "./GitHubAppInstallations.svelte";
  import WarningNote from "./WarningNote.svelte";
  import {
    goneRemoveConfirmation,
    offGitHub,
    replacedNotice,
    replacementReturn,
    takeReplaced,
  } from "./replacement.js";
  import { cancelReplacement, checkReplacement } from "./replacement-api.js";
  import { returnSearch } from "./return.js";
  import {
    type AppField,
    type AppFields,
    appFormProblems,
    type CardView,
    differentAppConfirmation,
    recheckNotice,
    readGitHubApp,
    removeConfirmation,
    removedNotice,
    removeGitHubApp,
    savedNotice,
    saveGitHubApp,
    webhookNotice,
    type WebhookFailure,
  } from "./github-app.js";
  import { goToSignIn } from "#lib/data/sign-in.js";

  // The GitHub App section of Settings → Connections (#5341): which app the
  // board uses, removing it, moving to another one, and with none, creating
  // one with GitHub's manifest flow (#5342) or by entering one the owner
  // already has (#5338). It reads and writes its own facts, so the page's Save
  // never touches it, and it reads how GitHub's way back ended. It sits inside
  // the page's form, so its by-hand fields are not a form of their own and
  // Enter is handled here.
  let {
    blocked = false,
    onbusy,
    onapp,
    embedded = false,
    onheading,
    onchange,
    locked = false,
  }: {
    // The page is writing, so nothing may be removed meanwhile.
    blocked?: boolean;
    onbusy?: (busy: boolean) => void;
    // The app in effect, whenever the card learns it: on the read and after a
    // save or removal, so the page's wording about it stays true.
    onapp?: (view: CardView) => void;
    // Set up as a step of the setup page (#5343): the step's own heading names
    // the card and takes the focus a heading would, the app is created for
    // that page to come back to, and the settings page's save note and
    // installation list, which it has its own place for, are left out.
    embedded?: boolean;
    // Where focus goes in place of this card's heading, when embedded.
    onheading?: () => void;
    // The app was saved, replaced or removed here, so the page around it can
    // read its own facts again. Not called for the first read.
    onchange?: () => void;
    // The board has no owner yet: the App can be entered but not changed,
    // which the server refuses too.
    locked?: boolean;
  } = $props();

  // Focus the heading that names this card, wherever it is. False when there
  // is none to focus.
  function focusTitle(): boolean {
    if (embedded) {
      onheading?.();
      return onheading !== undefined;
    }
    heading?.focus();
    return heading !== undefined;
  }

  const GUIDE = "/help/create-a-github-app-from-settings";
  const returnTo = $derived(embedded ? "setup" : "settings");

  let view = $state.raw<CardView | null>(null);
  let readFailed = $state(false);
  // Which question is open: removing the app, or moving to another.
  let confirming = $state<"" | "remove" | "different">("");
  // GitHubAppCreate is asking the server, or leaving for GitHub.
  let creating = $state(false);
  let busy = $state(false);
  let error = $state("");
  let done = $state("");
  let armedAt = 0;
  let confirmButton = $state<HTMLButtonElement>();
  let removeButton = $state<HTMLButtonElement>();
  let retryButton = $state<HTMLButtonElement>();
  let heading = $state<HTMLElement>();
  let doneLine = $state<HTMLElement>();
  let scope = $state<HTMLElement>();
  let back = $state.raw<AppReturn>({
    message: "",
    webhookNotSet: false,
    oldSignIn: "",
  });

  // Replacing the app with a new one: which step is open.
  let replaceStep = $state<"" | "confirm" | "delete" | "create">("");
  let deleteButton = $state<HTMLButtonElement>();
  let cancelling = $state(false);
  let search = $state("");
  const gone = $derived(offGitHub(view?.replacement));
  // The finish button is running the check the board has not yet recorded.
  let finishing = $state(false);
  const replacementEnding = $derived(
    view?.replacement ? replacementReturn(search) : null,
  );

  function show(next: CardView) {
    const dropped =
      !view?.replacement?.oldAppGone && (next.replacement?.oldAppGone ?? false);
    view = next;
    onapp?.(next);
    if (dropped) {
      hookFailure = "";
      formFor = "";
      onchange?.();
    }
  }

  function openReplace() {
    error = "";
    done = "";
    replaceStep = "confirm";
  }

  async function goToStep(next: "delete" | "create" | "") {
    replaceStep = next;
    if (next) return;
    await tick();
    if (deleteButton) deleteButton.focus();
    else focusTitle();
  }

  async function kept() {
    done = "Nothing was changed.";
    await goToStep("");
  }

  async function cancelUnfinished() {
    if (cancelling) return;
    error = "";
    done = "";
    cancelling = true;
    onbusy?.(true);
    const result = await cancelReplacement();
    if (result.kind === "signed-out") {
      goToSignIn();
      return;
    }
    cancelling = false;
    onbusy?.(false);
    if (result.kind !== "ok") {
      error = "The replacement could not be cancelled. Try again.";
      return;
    }
    show(result.view);
    done = "Nothing was changed.";
    await tick();
    focusTitle();
  }

  const FINISH_REFUSALS = {
    unreachable: "Couldn't check with GitHub, so nothing has changed.",
    refused:
      "GitHub sign-in is your only way in. Add a passkey or allow another account first.",
    failed: "The replacement could not be finished. Try again.",
  };

  // Creating the new app waits for the check that drops the old one.
  async function finishUnfinished() {
    if (finishing || !view?.app) return;
    error = "";
    done = "";
    if (view.replacement?.oldAppGone) {
      replaceStep = "create";
      return;
    }
    const { name } = view.app;
    finishing = true;
    onbusy?.(true);
    const result = await checkReplacement();
    if (result.kind === "signed-out") {
      goToSignIn();
      return;
    }
    if (result.kind === "exists") {
      const read = await readGitHubApp();
      if (read.kind === "read") show(read.view);
    }
    finishing = false;
    onbusy?.(false);
    if (result.kind === "ok") {
      show(result.view);
      replaceStep = "create";
    } else if (result.kind === "exists") {
      error = `GitHub still has ${name}, so nothing has changed.`;
    } else error = FINISH_REFUSALS[result.kind];
  }

  onMount(async () => {
    // Before the read, so a failed read still says how the way back ended.
    search = returnSearch();
    back = appReturn(search);
    const read = await readGitHubApp();
    if (read.kind === "signed-out") {
      goToSignIn();
      return;
    }
    if (read.kind === "read") {
      view = read.view;
      onapp?.(read.view);
      sayReplaced(read.view);
    } else readFailed = true;
  });

  // Back from GitHub with a new app in the place of the one being replaced.
  function sayReplaced(read: CardView) {
    if (!read.app || read.replacement || back.message) return;
    const old = takeReplaced(read.app);
    if (old) done = replacedNotice(old, read.app.name);
  }

  // What is removed: the saved app, or the one that can't be opened.
  const target = $derived({ name: view?.app?.name ?? null });
  const removable = $derived(
    view !== null && (view.unreadable || view.app !== null),
  );
  // The app can be left for another one, once the board can keep secrets. An
  // unreadable saved app is removed first.
  const movable = $derived(
    view?.app != null && view.canSave && !view.unreadable,
  );
  const confirmation = $derived(
    confirming === "different"
      ? differentAppConfirmation(view?.app?.name ?? "")
      : gone
        ? goneRemoveConfirmation(target.name ?? "the app")
        : removeConfirmation(target),
  );

  // The form for an app entered by hand. The secrets are write-only: they
  // are cleared once saved and never come back from the server.
  // Only replacing the secret or key, or trying the webhook again, asks for the
  // App ID; GitHub says it for any other app (#8409).
  const empty = (appId?: string): AppFields => ({
    appId,
    clientId: "",
    clientSecret: "",
    privateKey: "",
    webhook: false,
  });
  let fields = $state<AppFields>(empty());
  let fieldErrors = $state<Partial<Record<AppField, string>>>({});
  let saving = $state(false);
  // The form is open on an app in effect: to try its webhook again, to replace
  // its client secret or private key with the same App ID, or to save another
  // one.
  let formFor = $state<"" | "webhook" | "replace" | "different">("");
  // With no app, or moving to a different one, the create form and the by-hand
  // form take turns (#5342): only one is on the page at a time.
  let entering = $state(false);
  let enterButton = $state<HTMLButtonElement>();
  let formHeading = $state<HTMLElement>();
  const retrying = $derived(formFor === "webhook");
  const replacing = $derived(formFor === "replace");
  const moving = $derived(formFor === "different");
  const replaceable = $derived(
    !!view?.app &&
      view.canSave &&
      !view.unreadable &&
      !locked &&
      !embedded &&
      !formFor,
  );
  let replaceButton = $state<HTMLButtonElement>();
  let differentButton = $state<HTMLButtonElement>();
  let differentHeading = $state<HTMLElement>();
  let formError = $state("");
  // The file the private key was read from, said beside the field. The key
  // itself is only ever in the field.
  let pemFrom = $state("");
  let pemFile = $state<HTMLInputElement>();
  const inputs: Partial<Record<AppField, HTMLElement>> = {};
  const FIELD_ORDER: AppField[] = [
    "appId",
    "clientId",
    "clientSecret",
    "privateKey",
  ];

  // Why the webhook of the app just saved was not set, from that save's answer.
  // A reload no longer has it.
  let hookFailure = $state<WebhookFailure>("");

  const hookNotice = $derived(
    view?.app ? webhookNotice(view.app, view.publicAddress, hookFailure) : null,
  );
  const missing = $derived(view?.app?.missing ?? []);
  const optional = $derived(view?.app?.optionalMissing ?? []);

  // Ask again what the app has on GitHub, after it was changed there. The
  // answer is announced; the warning goes by itself once nothing is missing.
  let rechecking = $state(false);
  let checkError = $state("");
  let recheckButton = $state<HTMLButtonElement>();
  async function recheck() {
    if (rechecking) return;
    rechecking = true;
    checkError = "";
    done = "";
    const read = await readGitHubApp();
    rechecking = false;
    if (read.kind === "signed-out") {
      goToSignIn();
      return;
    }
    if (read.kind !== "read" || !read.view.app) {
      checkError =
        "The app's permissions could not be checked just now. Try again.";
      return;
    }
    view = read.view;
    onapp?.(read.view);
    done = recheckNotice(read.view.app);
    if (missing.length === 0) {
      // The button is gone with the warning.
      await tick();
      focusTitle();
    }
  }

  async function retryHook() {
    fields = { ...empty(""), webhook: true };
    fieldErrors = {};
    formError = "";
    done = "";
    formFor = "webhook";
    await tick();
    inputs.appId?.focus();
  }

  async function replaceSecret() {
    fields = empty("");
    fieldErrors = {};
    formError = "";
    error = "";
    done = "";
    formFor = "replace";
    await tick();
    inputs.appId?.focus();
  }

  async function startEntering() {
    fields = empty();
    fieldErrors = {};
    formError = "";
    done = "";
    entering = true;
    await tick();
    formHeading?.focus();
  }

  // Back to the create form, forgetting what was typed.
  async function stopEntering() {
    entering = false;
    fields = empty();
    fieldErrors = {};
    formError = "";
    pemFrom = "";
    await tick();
    enterButton?.focus();
  }

  async function stopForm() {
    const was = formFor;
    entering = false;
    formFor = "";
    fields = empty();
    fieldErrors = {};
    formError = "";
    await tick();
    const opener = {
      replace: replaceButton,
      webhook: retryButton,
      different: differentButton,
    };
    if (was) opener[was]?.focus();
  }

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
    // A box left ticked is not sent for an address GitHub can't reach.
    const result = await saveGitHubApp({
      ...fields,
      webhook: fields.webhook && (view?.publicAddress ?? false),
    });
    if (result.kind === "signed-out") {
      goToSignIn();
      return;
    }
    saving = false;
    onbusy?.(false);
    if (result.kind === "saved") {
      fields = empty();
      formFor = "";
      view = result.view;
      hookFailure = result.webhookFailure;
      onapp?.(result.view);
      error = "";
      done = savedNotice(result.view.app?.name ?? "the app", result, locked);
      onchange?.();
      // The form is gone with the need for it.
      await tick();
      focusTitle();
      return;
    }
    done = "";
    if (result.kind === "invalid" && result.field) {
      fieldErrors = { [result.field]: result.message };
      await focusFirstInvalid();
      return;
    }
    formError = result.message;
    // The app may be in effect already, so the secrets have no business
    // staying in the page. A refusal keeps them, so they can be corrected.
    if (result.kind === "failed" && result.applied) {
      fields.clientSecret = "";
      fields.privateKey = "";
    }
  }

  function onkeydown(e: KeyboardEvent) {
    if (e.key !== "Enter" || e.isComposing) return;
    // Not the page's form, and not a new line in the key.
    if ((e.target as HTMLElement).tagName === "TEXTAREA") return;
    e.preventDefault();
    save();
  }

  // Fill the private key from a .pem file. It is read here, into the field, and
  // goes nowhere else; the input is emptied so the page keeps no handle to it.
  async function choosePem(e: Event & { currentTarget: HTMLInputElement }) {
    const input = e.currentTarget;
    const file = input.files?.[0];
    if (!file) return;
    const result = await readPemFile(file);
    input.value = "";
    if (result.kind === "read") {
      fields.privateKey = result.text;
      edited("privateKey");
      pemFrom = file.name;
      return;
    }
    fieldErrors = { ...fieldErrors, privateKey: result.message };
    await focusFirstInvalid();
  }

  function edited(name: AppField) {
    if (name === "privateKey") pemFrom = "";
    if (!fieldErrors[name]) return;
    const { [name]: _gone, ...rest } = fieldErrors;
    fieldErrors = rest;
  }

  async function open(question: "remove" | "different") {
    error = "";
    done = "";
    confirming = question;
    armedAt = Date.now();
    await tick();
    confirmButton?.focus();
  }

  async function cancel() {
    const was = confirming;
    confirming = "";
    await tick();
    (was === "different" ? differentButton : removeButton)?.focus();
  }

  // The second half of a double click on the button that opened the question.
  const tooSoon = () => Date.now() - armedAt < CONFIRM_GUARD_MS;

  async function startDifferent() {
    if (tooSoon()) return;
    confirming = "";
    fields = empty();
    fieldErrors = {};
    formError = "";
    entering = false;
    formFor = "different";
    await tick();
    differentHeading?.focus();
  }

  async function confirm() {
    if (tooSoon()) return;
    busy = true;
    onbusy?.(true);
    const result = await removeGitHubApp();
    if (result.kind === "signed-out") {
      goToSignIn();
      return;
    }
    busy = false;
    confirming = "";
    onbusy?.(false);
    if (result.kind === "failed") {
      error = result.message;
      await tick();
      removeButton?.focus();
      return;
    }
    hookFailure = "";
    // A form or step left open was about the app that is gone.
    formFor = "";
    replaceStep = "";
    view = result.view;
    onapp?.(result.view);
    done = removedNotice(result);
    onchange?.();
    // The button that asked is gone with the saved app.
    await tick();
    if (!focusTitle()) doneLine?.focus();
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
        autocomplete="new-password"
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
        autocomplete={kind === "password" ? "new-password" : "off"}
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

{#snippet guideLink()}
  <p class="guide-link">
    <a href={GUIDE} target="_blank" rel="noopener">
      Setup guide (opens in a new tab)
    </a>
  </p>
{/snippet}

{#snippet enterToggle()}
  <ConnectionButton
    label="Enter an existing app instead"
    busyLabel="Enter an existing app instead"
    disabled={creating}
    bind:element={enterButton}
    onclick={startEntering}
  />
{/snippet}

{#snippet form()}
  <div class="app-form" role="group" aria-labelledby="github-app-form-title">
    <h4 id="github-app-form-title" tabindex="-1" bind:this={formHeading}>
      {retrying
        ? "Try the webhook again"
        : replacing
          ? "Replace the secret or key"
          : "Enter an existing app"}
    </h4>
    {#if !retrying && !replacing && view}
      <GitHubAppSteps urls={view.urls} />
    {/if}
    {#if retrying}
      <p>
        Enter the app's details again, with the same App ID. The board keeps the
        app's sign-in and installations.
      </p>
    {:else if replacing}
      <p>
        Enter the app's details again, with the same App ID and the new client
        secret or private key. Saving keeps the app's sign-in and installations.
      </p>
    {/if}
    {#if retrying || replacing}
      {@render input(
        "appId",
        "App ID",
        "The number at the top of the app's settings page on GitHub.",
        "text",
      )}
    {:else}
      <p>The board reads the App ID, name and permissions from GitHub.</p>
    {/if}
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
      "Paste the whole text of the .pem file, or choose the file. Stored encrypted and never shown again.",
      "area",
    )}
    <div class="pem-row">
      <ConnectionButton
        label="Choose .pem file"
        busyLabel="Choose .pem file"
        disabled={saving}
        onclick={() => pemFile?.click()}
      />
      <!-- Only the button is in the tab order; the file input is its engine. -->
      <input
        bind:this={pemFile}
        type="file"
        accept=".pem,.key,application/x-pem-file,text/plain"
        hidden
        tabindex="-1"
        aria-hidden="true"
        onchange={choosePem}
      />
      <span class="field-hint" aria-live="polite">
        {fields.privateKey && pemFrom ? `Key read from ${pemFrom}.` : ""}
      </span>
    </div>
    <div class="choice-row">
      <label class="choice">
        <input
          type="checkbox"
          bind:checked={fields.webhook}
          disabled={!view?.publicAddress}
          aria-describedby="github-app-hook-hint"
          {onkeydown}
        />
        Set up instant updates
      </label>
      <p class="field-hint" id="github-app-hook-hint">
        {#if view?.publicAddress}
          GitHub tells the board about changes as they happen. The board sets
          the app's webhook and makes its secret, which is never shown. Leave
          this empty and nothing changes on GitHub.
        {:else}
          This board's address is one GitHub can't reach, so instant updates are
          off. The board checks for changes on its own schedule instead.
          Everything else works.
        {/if}
      </p>
    </div>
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
      {#if entering}
        <ConnectionButton
          label="Cancel"
          busyLabel="Cancel"
          name="Cancel: enter an existing app"
          disabled={saving || creating}
          onclick={stopEntering}
        />
      {:else if formFor}
        <ConnectionButton
          label="Cancel"
          busyLabel="Cancel"
          name={`Cancel: ${
            moving
              ? "use a different app"
              : replacing
                ? "replace secret or key"
                : "try the webhook again"
          }`}
          disabled={saving || creating}
          onclick={stopForm}
        />
      {/if}
    </ConnectionActions>
  </div>
{/snippet}

<!-- The replaced app's grant may still stand, whatever the card shows now. -->
{#snippet oldSignIn()}
  {#if back.oldSignIn}
    <p class="note" role="alert">{back.oldSignIn}</p>
  {/if}
{/snippet}

<!-- Escape closes the confirmation it is pressed in, not every open one. -->
<svelte:window
  onkeydown={(e) => {
    if (e.key !== "Escape" || busy || saving || creating) return;
    if (!scope?.contains(e.target as Node)) return;
    if (confirming) cancel();
    else if (replaceStep === "confirm" || replaceStep === "create")
      goToStep("");
    else if (entering && !moving) stopEntering();
    else if (formFor && view?.app) stopForm();
  }}
/>

{#if view && (view.app || view.unreadable)}
  <div class={["github-app", { embedded }]} bind:this={scope}>
    {#if !embedded}
      <h3 tabindex="-1" bind:this={heading}>GitHub App</h3>
    {/if}

    {#if replacementEnding}
      <p
        class="problem"
        role="alert"
        tabindex="-1"
        {@attach (el) => el.focus()}
      >
        {replacementEnding.message}
        {#if replacementEnding.deleteNewApp && view.replacement?.appsUrl}
          <a
            href={view.replacement.appsUrl}
            target="_blank"
            rel="noopener noreferrer"
          >
            Open your GitHub Apps (opens in a new tab)
          </a>
        {/if}
      </p>
    {:else if back.message}
      <p class="problem" role="alert">
        {back.message}
        {#if movable && !locked}It is under Use a different app.{/if}
      </p>
    {/if}
    {@render oldSignIn()}
    {#if view.app && view.replacement && !locked && !confirming && !replaceStep}
      <GitHubAppReplaceNote
        name={view.app.name}
        {gone}
        busy={cancelling}
        {finishing}
        disabled={blocked}
        bind:removeButton
        onfinish={finishUnfinished}
        onremove={() => open("remove")}
        oncancel={cancelUnfinished}
      />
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
        saved with, or {locked
          ? "press Choose another way below"
          : "remove the saved app"}. Until then the board has no GitHub App.
      </p>
    {/if}

    {#if view.app && !gone}
      <p class="connection-status app-name">
        <strong>{view.app.name}</strong>
      </p>
      <p>
        Read from GitHub: App ID {view.app.appId}{view.app.slug
          ? `, slug ${view.app.slug}`
          : ""}.{view.app.checked &&
        missing.length === 0 &&
        optional.length === 0
          ? " The app asks for every permission the board needs."
          : ""}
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
        <a href={GUIDE} target="_blank" rel="noopener">
          Setup guide (opens in a new tab)
        </a>
      </p>
      {#if missing.length > 0}
        <div id="github-app-missing">
          <WarningNote title="Required: {missing.length} missing">
            <p>These parts of the board don't work until you turn them on.</p>
            <PermissionRows items={missing} required />
            <PermissionSteps
              items={missing}
              pages={view.app.installationPages}
              permissionsUrl={view.app.permissionsUrl}
            />
            {#snippet actions()}
              {#if checkError}
                <p class="problem" role="alert">{checkError}</p>
              {/if}
              <ConnectionActions stacked>
                {#if view?.app?.settingsUrl}
                  <a
                    class="btn btn-secondary"
                    href={view.app.settingsUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    Open the app on GitHub (opens in a new tab)
                  </a>
                {/if}
                <ConnectionButton
                  label="Check again"
                  busyLabel="Checking…"
                  busy={rechecking}
                  keepFocus
                  disabled={blocked}
                  bind:element={recheckButton}
                  onclick={recheck}
                />
              </ConnectionActions>
            {/snippet}
          </WarningNote>
        </div>
      {/if}
      {#if optional.length > 0}
        <div class="note" id="github-app-optional">
          <strong>Optional: {optional.length} not turned on</strong>
          <p>Everything else works without these.</p>
          <PermissionRows items={optional} />
          <PermissionSteps
            items={optional}
            pages={view.app.installationPages}
            permissionsUrl={view.app.permissionsUrl}
          />
        </div>
      {/if}
      {#if !embedded}
        <GitHubAppInstallations installations={view.app.installations} />
      {/if}
      <!-- Signing in sets the webhook of an app entered before the board had
           an owner, so there is nothing to report or retry until then. -->
      {#if hookNotice && !(locked && view.app.webhook === "not_set" && view.publicAddress)}
        {#if view.app.webhook === "not_set"}
          <div id="github-app-webhook">
            <WarningNote title="Webhook not set">
              <p>{hookNotice.text}</p>
              {#snippet actions()}
                {#if hookNotice?.retry && !retrying}
                  <ConnectionActions>
                    <ConnectionButton
                      label="Try the webhook again"
                      busyLabel="Try the webhook again"
                      disabled={blocked}
                      bind:element={retryButton}
                      onclick={retryHook}
                    />
                  </ConnectionActions>
                {/if}
              {/snippet}
            </WarningNote>
          </div>
        {:else}
          <p class="note" id="github-app-webhook">{hookNotice.text}</p>
        {/if}
      {/if}
      {#if moving}
        <div
          class="app-form"
          role="group"
          aria-labelledby="github-app-different-title"
        >
          <h4
            id="github-app-different-title"
            tabindex="-1"
            bind:this={differentHeading}
          >
            A different app
          </h4>
          <p>
            The board uses {view.app.name} until another app is created or saved.
          </p>
          {#if entering}
            {@render form()}
          {:else}
            <GitHubAppCreate
              {returnTo}
              publicAddress={view.publicAddress}
              onbusy={(value) => {
                creating = value;
                onbusy?.(value);
              }}
            />
            <ConnectionActions>
              {@render enterToggle()}
              <ConnectionButton
                label="Cancel"
                busyLabel="Cancel"
                name="Cancel: use a different app"
                disabled={creating}
                onclick={stopForm}
              />
            </ConnectionActions>
          {/if}
        </div>
      {:else if formFor}
        {@render form()}
      {/if}
    {/if}

    {#if replaceStep && view.app && !confirming}
      <GitHubAppReplace
        step={replaceStep}
        {view}
        {returnTo}
        {blocked}
        onstep={goToStep}
        onview={show}
        oncancelled={kept}
        onbusy={(value) => {
          creating = value;
          onbusy?.(value);
        }}
      />
    {:else if confirming}
      <div class="confirmation" id="github-app-confirm-text">
        <h4>{confirmation.heading}</h4>
        {#each confirmation.paragraphs as paragraph (paragraph)}
          <p>{paragraph}</p>
        {/each}
        <ConnectionActions>
          <ConnectionButton
            variant="warning"
            label={confirmation.confirm}
            busyLabel={confirmation.busy}
            describedby="github-app-confirm-text"
            {busy}
            keepFocus
            disabled={blocked && !busy}
            bind:element={confirmButton}
            onclick={confirming === "different" ? startDifferent : confirm}
          />
          <ConnectionButton
            label="Cancel"
            busyLabel="Cancel"
            name={`Cancel: ${confirmation.heading}`}
            disabled={busy}
            onclick={cancel}
          />
        </ConnectionActions>
      </div>
    {:else if locked}
      {#if view.app && !view.unreadable}
        <p class="note">
          You can change this app in Settings once the board is yours.
        </p>
      {/if}
    {:else if !gone && (replaceable || removable || (movable && !moving))}
      <ConnectionActions>
        {#if replaceable}
          <ConnectionButton
            label="Delete and recreate app"
            busyLabel="Delete and recreate app"
            disabled={blocked}
            bind:element={deleteButton}
            onclick={openReplace}
          />
        {/if}
        {#if movable && !moving}
          <ConnectionButton
            label="Use a different app"
            busyLabel="Use a different app"
            disabled={blocked}
            bind:element={differentButton}
            onclick={() => open("different")}
          />
        {/if}
        {#if view.app && view.canSave && !formFor}
          <ConnectionButton
            label="Replace secret or key"
            busyLabel="Replace secret or key"
            disabled={blocked}
            bind:element={replaceButton}
            onclick={replaceSecret}
          />
        {/if}
        {#if removable}
          <ConnectionButton
            label="Remove saved app"
            busyLabel="Remove saved app"
            disabled={blocked}
            bind:element={removeButton}
            onclick={() => open("remove")}
          />
        {/if}
      </ConnectionActions>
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
    {#if !embedded}
      <p class="save-note">
        The GitHub App saves on its own. The Save button below is for the
        Forgejo card.
      </p>
    {/if}
  </div>
{:else if view}
  <div class={["github-app", { embedded }]} bind:this={scope}>
    {#if !embedded}
      <h3 tabindex="-1" bind:this={heading}>GitHub App</h3>
    {/if}
    {#if back.message}
      <p class="problem" role="alert">{back.message}</p>
    {/if}
    {@render oldSignIn()}
    {#if view.canSave}
      <p>
        The board reads GitHub through a GitHub App that you own. Create one
        here or enter one you already have.
      </p>
      {#if entering}
        {@render form()}
      {:else}
        <GitHubAppCreate
          {returnTo}
          publicAddress={view.publicAddress}
          onbusy={(value) => {
            creating = value;
            onbusy?.(value);
          }}
        />
        <ConnectionActions>{@render enterToggle()}</ConnectionActions>
      {/if}
      {@render guideLink()}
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
  {#if back.message}
    <p class="problem" role="alert">{back.message}</p>
  {/if}
  {@render oldSignIn()}
  <p class="github-app read-failed">
    Which GitHub App the board uses could not be read just now. Reload the page
    to try again.
  </p>
{:else}
  <div aria-busy="true">
    <LoadingRows message="Loading the GitHub App…" />
  </div>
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
  h3:focus,
  h4:focus {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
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
  /* On the setup page the step is the card, so nothing divides it from what
     follows. */
  .github-app.embedded {
    border-bottom: 0;
    padding-bottom: 0;
    margin-bottom: 0;
  }
  .app-form {
    margin-top: 12px;
  }
  /* Optional permissions are a plain bordered box under the warning, with the
     warning's spacing. */
  #github-app-optional {
    margin: 0 0 12px;
    padding: 10px 12px;
    border: 1px solid var(--border-strong);
    border-radius: 8px;
  }
  #github-app-optional p {
    margin: 4px 0 0;
  }
  /* A link on a line of its own is a target of its own: at least 24px. */
  .guide-link a {
    display: inline-block;
    padding-block: 3px;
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
  .choice {
    display: inline-flex;
    align-items: center;
    gap: 8px;
  }
  .pem-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px 12px;
    margin-bottom: 12px;
  }
  .done:empty {
    margin: 0;
  }
  @media (width <= 760px) {
    .choice {
      min-height: var(--tap);
    }
    a {
      display: inline-flex;
      align-items: center;
      min-height: var(--tap);
    }
  }
</style>
