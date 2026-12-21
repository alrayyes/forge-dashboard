<script lang="ts">
  import { tick } from "svelte";
  import ConnectionActions from "./ConnectionActions.svelte";
  import ConnectionButton from "./ConnectionButton.svelte";
  import {
    checkOwner,
    manifestPermissions,
    type OwnerKind,
    postManifest,
    startManifest,
    webhookChoice,
  } from "./create-app.js";
  import { rememberAppCreation } from "./return.js";
  import { goToSignIn } from "#lib/data/sign-in.js";

  // Create the GitHub App with GitHub's manifest flow (#5342). It sits inside
  // the settings form, so it is a group of fields and a button, never a nested
  // form, and Enter in its field creates the app instead of saving the page.
  let {
    publicAddress,
    returnTo = "settings",
    onbusy,
  }: {
    // Where the owner comes back to from GitHub.
    returnTo?: "settings" | "setup";
    // GitHub can reach the board, so instant updates can be on.
    publicAddress: boolean;
    onbusy?: (busy: boolean) => void;
  } = $props();

  const hook = $derived(webhookChoice(publicAddress));

  let kind = $state<OwnerKind>("account");
  let owner = $state("");
  let wantsHook = $state<boolean | null>(null);
  let busy = $state(false);
  let leaving = $state(false);
  let problem = $state("");
  let ownerProblem = $state(false);
  let button = $state<HTMLButtonElement>();
  let problemElement = $state<HTMLElement>();

  const webhook = $derived(hook.disabled ? false : (wantsHook ?? hook.checked));

  async function create() {
    if (busy) return;
    problem = "";
    ownerProblem = false;
    const wrong = checkOwner(kind, owner);
    if (wrong) {
      problem = wrong;
      ownerProblem = true;
      await tick();
      problemElement?.focus();
      return;
    }
    busy = true;
    onbusy?.(true);
    const result = await startManifest({
      owner: kind === "organization" ? owner : "",
      webhook,
      returnTo,
    });
    if (result.kind === "signed-out") {
      goToSignIn();
      return;
    }
    if (result.kind === "failed") {
      busy = false;
      onbusy?.(false);
      problem = result.message;
      ownerProblem = result.field === "owner";
      await tick();
      problemElement?.focus();
      return;
    }
    // Stays busy: the browser is leaving, and the page announces where to.
    leaving = true;
    // The way back to /setup carries nothing to say the app was made.
    if (returnTo === "setup") rememberAppCreation();
    postManifest(result.start);
  }

  // Enter in any field of this group would save the page's own form, so it
  // creates the app instead.
  function onenter(e: KeyboardEvent) {
    // Enter that picks a character in an input method is not a submit.
    if (e.key !== "Enter" || e.isComposing) return;
    e.preventDefault();
    if (!e.repeat) create();
  }

  // Back from GitHub may restore this page as it was left, still busy.
  function onpageshow(e: PageTransitionEvent) {
    if (!e.persisted) return;
    busy = false;
    leaving = false;
    onbusy?.(false);
  }
</script>

<svelte:window {onpageshow} />

<div class="create" role="group" aria-labelledby="github-app-create-title">
  <h4 id="github-app-create-title">Create a GitHub App</h4>
  <p>
    The app is how the board signs you in to GitHub and reads your repositories.
    The board prepares it, GitHub shows you its name and permissions, and you
    confirm there.
  </p>

  <fieldset>
    <legend>Who should own the app?</legend>
    <label class="choice">
      <input
        type="radio"
        name="github-app-owner"
        value="account"
        bind:group={kind}
        onkeydown={onenter}
      />
      My account
    </label>
    <label class="choice">
      <input
        type="radio"
        name="github-app-owner"
        value="organization"
        bind:group={kind}
        onkeydown={onenter}
      />
      An organization
    </label>
  </fieldset>

  {#if kind === "organization"}
    <div class="field">
      <label for="github-app-owner-name">Organization name</label>
      <input
        id="github-app-owner-name"
        type="text"
        autocomplete="off"
        spellcheck="false"
        placeholder="octo-demo"
        bind:value={owner}
        aria-invalid={ownerProblem ? "true" : undefined}
        aria-describedby={ownerProblem
          ? "github-app-create-problem"
          : undefined}
        onkeydown={onenter}
      />
    </div>
  {/if}

  <p>
    The app is private: only the account or organization that owns it can
    install it.
  </p>

  <div class="choice-row">
    <label class="choice">
      <input
        type="checkbox"
        checked={webhook}
        disabled={hook.disabled}
        aria-describedby="github-app-create-hook"
        onchange={(e) => (wantsHook = e.currentTarget.checked)}
        onkeydown={onenter}
      />
      Instant updates
    </label>
    <p class="hint" id="github-app-create-hook">
      {#if hook.disabled}
        {hook.reason}
      {:else}
        GitHub tells the board about changes as they happen. The board sets this
        up for you.
      {/if}
    </p>
  </div>

  <h5>What the app asks GitHub for</h5>
  <ul>
    {#each manifestPermissions() as line (line)}
      <li>{line}</li>
    {/each}
  </ul>

  <ConnectionActions>
    <ConnectionButton
      variant="primary"
      label="Create a GitHub App"
      busyLabel="Opening GitHub…"
      {busy}
      keepFocus
      bind:element={button}
      onclick={create}
    />
  </ConnectionActions>
  {#if problem}
    <p
      class="problem"
      id="github-app-create-problem"
      role="alert"
      tabindex="-1"
      bind:this={problemElement}
    >
      {problem}
    </p>
  {/if}
  <p class="hint" aria-live="polite">
    {#if leaving}
      Opening GitHub in this tab. Press Create GitHub App there within one hour,
      or the board will not accept the result.
    {:else}
      Confirm the app's name on GitHub, then press Create GitHub App. You have
      one hour.
    {/if}
  </p>
</div>

<style>
  h4 {
    margin: 0 0 8px;
    font-size: 0.875rem;
    color: var(--ink);
  }
  h5 {
    margin: 12px 0 4px;
    font-size: 0.8125rem;
  }
  fieldset {
    border: 0;
    padding: 0;
    margin: 12px 0;
  }
  legend {
    padding: 0;
    font-weight: 600;
    margin-bottom: 4px;
  }
  .choice {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    margin-right: 16px;
  }
  .hint {
    color: var(--ink-2);
    font-size: 0.8125rem;
  }
  ul {
    margin: 0;
    padding-left: 20px;
  }
  @media (width <= 760px) {
    .choice {
      min-height: var(--tap);
    }
  }
</style>
