<script lang="ts">
  import { tick } from "svelte";
  import { CONFIRM_GUARD_MS } from "#lib/data/confirm-arm.js";
  import { goToSignIn } from "#lib/data/sign-in.js";
  import ConnectionActions from "./ConnectionActions.svelte";
  import ConnectionButton from "./ConnectionButton.svelte";
  import { postManifest, startManifest, webhookChoice } from "./create-app.js";
  import type { CardView } from "./github-app.js";
  import { goneSentence, rememberReplaced } from "./replacement.js";
  import {
    cancelReplacement,
    checkReplacement,
    type ReplaceResult,
    startReplacement,
  } from "./replacement-api.js";
  import WarningNote from "./WarningNote.svelte";

  // The steps of replacing the app: the warning, deleting the old one on
  // GitHub, and creating the new one. It sits inside the settings form, so
  // none of it is a form of its own.
  let {
    step,
    view,
    returnTo,
    blocked = false,
    onstep,
    onview,
    oncancelled,
    onbusy,
  }: {
    step: "confirm" | "delete" | "create";
    // The card's facts, with an app.
    view: CardView;
    returnTo: "settings" | "setup";
    blocked?: boolean;
    // "" closes the steps.
    onstep: (step: "delete" | "create" | "") => void;
    onview: (view: CardView) => void;
    // The owner gave up with the old app still there.
    oncancelled: () => void;
    onbusy: (busy: boolean) => void;
  } = $props();

  const name = $derived(view.app?.name ?? "the app");
  const replacement = $derived(view.replacement);
  const hook = $derived(webhookChoice(view.publicAddress));
  let wantsHook = $state<boolean | null>(null);
  const webhook = $derived(hook.disabled ? false : (wantsHook ?? hook.checked));

  let busy = $state<"" | "go" | "cancel">("");
  let error = $state("");
  let refused = $state(false);
  let unreachable = $state(false);
  // Gone to GitHub: the buttons stay busy until the page is left.
  let leaving = $state(false);
  const armedAt = Date.now();

  const UNCHECKED = "Couldn't check with GitHub, so nothing has changed.";
  const FAILED = "That didn't work, so nothing has changed. Try again.";

  function working(what: typeof busy) {
    busy = what;
    onbusy(what !== "");
  }

  // Runs one request and says how it went; null once there is nothing left to
  // do here.
  async function ask(
    what: "go" | "cancel",
    request: () => Promise<ReplaceResult>,
  ): Promise<CardView | null> {
    if (busy || blocked) return null;
    error = "";
    unreachable = false;
    working(what);
    const result = await request();
    if (result.kind === "signed-out") {
      goToSignIn();
      return null;
    }
    working("");
    if (result.kind === "ok") return result.view;
    if (result.kind === "refused") {
      refused = true;
      return null;
    }
    unreachable = result.kind === "unreachable";
    error =
      result.kind === "exists"
        ? `GitHub still has ${name}. Delete it there, then try again.`
        : unreachable
          ? UNCHECKED
          : FAILED;
    return null;
  }

  async function start() {
    // The second half of a double click on the button that opened this.
    if (Date.now() - armedAt < CONFIRM_GUARD_MS) return;
    const next = await ask("go", () => startReplacement());
    if (!next) return;
    onview(next);
    onstep(next.replacement?.oldAppGone ? "create" : "delete");
  }

  async function check() {
    const next = await ask("go", () => checkReplacement());
    if (!next) return;
    onview(next);
    onstep("create");
  }

  async function keep() {
    const next = await ask("cancel", () => cancelReplacement());
    if (!next) return;
    onview(next);
    oncancelled();
  }

  async function create() {
    if (busy || blocked || !replacement || !view.app) return;
    error = "";
    working("go");
    const result = await startManifest({
      owner: replacement.organization ? replacement.owner : "",
      webhook,
      returnTo,
    });
    if (result.kind === "signed-out") {
      goToSignIn();
      return;
    }
    if (result.kind === "failed") {
      working("");
      error = result.message;
      return;
    }
    leaving = true;
    rememberReplaced({ name, appId: view.app.appId });
    await tick();
    postManifest(result.start);
  }

  // Coming back with the Back button restores the page as it was left.
  function restored(e: PageTransitionEvent) {
    if (!e.persisted) return;
    leaving = false;
    working("");
  }

  const heading = $derived(
    step === "confirm"
      ? "Delete and recreate app"
      : step === "delete"
        ? `Step 1 of 2: delete ${name} on GitHub`
        : "Step 2 of 2: create the new app",
  );
  const owner = $derived(
    !replacement?.owner
      ? "Your account"
      : replacement.organization
        ? `The ${replacement.owner} organization`
        : `Your account, ${replacement.owner}`,
  );
  const oldPage = $derived(replacement?.deleteUrl || replacement?.appsUrl);
</script>

<svelte:window onpageshow={restored} />

<div class="replace" id="github-app-replace">
  {#key step}
    <h4 tabindex="-1" {@attach (el) => el.focus()}>{heading}</h4>
  {/key}

  {#if refused}
    <WarningNote title="You can't replace it yet">
      <p>
        GitHub sign-in is your only way in, and replacing the app removes it.
        Add a passkey or allow another account first.
      </p>
      <p><a href="/account.html">Open Account</a></p>
    </WarningNote>
  {:else if step === "confirm"}
    <p>
      You delete {name} on GitHub, then create a new app under the same owner. The
      board can't delete it for you.
    </p>
    <p>
      <strong>Deleting it uninstalls it everywhere.</strong> GitHub repositories leave
      the board until the new app is installed.
    </p>
    <p>
      The new app is private, so accounts other than its owner may not be able
      to install it.
    </p>
    <p>
      Your linked GitHub account is removed too, so you link it again. GitHub
      sign-in stays off until you allow it again.
    </p>
  {:else if step === "delete"}
    <ol>
      <li>Open the app's <strong>Advanced</strong> page.</li>
      <li>Press <strong>Delete GitHub App</strong>.</li>
      <li>Type the app's name to confirm.</li>
      <li>Come back to this tab.</li>
    </ol>
    {#if oldPage}
      <p>
        <a href={oldPage} target="_blank" rel="noopener noreferrer">
          Open the Advanced page on GitHub (opens in a new tab)
        </a>
      </p>
    {/if}
  {:else}
    <dl>
      <dt>Name</dt>
      <dd>
        The board picks a new name. You can change it on GitHub before creating
        the app.
      </dd>
      <dt>Owner</dt>
      <dd>{owner}</dd>
      <dt>Permissions</dt>
      <dd>Everything the board asks a new app for.</dd>
    </dl>
    <p>
      <label class="choice">
        <input
          type="checkbox"
          checked={webhook}
          disabled={hook.disabled || busy !== ""}
          onchange={(e) => (wantsHook = e.currentTarget.checked)}
        />
        Instant updates
      </label>
    </p>
    {#if hook.reason}<p class="field-hint">{hook.reason}</p>{/if}
    <p>{goneSentence(name)}</p>
    <p>
      The new app is private, so accounts other than its owner may not be able
      to install it.
    </p>
  {/if}

  {#if error}
    <p class="problem" role="alert" tabindex="-1" {@attach (el) => el.focus()}>
      {error}
    </p>
  {/if}

  <ConnectionActions>
    {#if !refused && step === "confirm"}
      <ConnectionButton
        variant="warning"
        label="Continue"
        busyLabel="Continue"
        busy={busy === "go"}
        keepFocus
        onclick={start}
      />
    {:else if !refused && step === "delete"}
      <ConnectionButton
        variant="primary"
        label={unreachable ? "Try again" : "I have deleted it"}
        busyLabel="Checking…"
        busy={busy === "go"}
        keepFocus
        disabled={blocked && busy === ""}
        onclick={check}
      />
    {:else if !refused}
      <ConnectionButton
        variant="primary"
        label="Create the new app"
        busyLabel="Opening GitHub…"
        busy={busy === "go"}
        keepFocus
        disabled={blocked && busy === ""}
        onclick={create}
      />
    {/if}
    <ConnectionButton
      label="Cancel"
      busyLabel="Cancel"
      name={`Cancel: ${heading}`}
      disabled={busy !== ""}
      onclick={step === "delete" && !refused ? keep : () => onstep("")}
    />
  </ConnectionActions>

  {#if step === "create"}
    <p class="field-hint" aria-live="polite">
      {leaving
        ? "Opening GitHub in this tab. Confirm there within one hour."
        : "You have one hour to confirm on GitHub."}
    </p>
  {/if}
</div>

<style>
  .replace {
    margin-top: 12px;
    padding: 12px;
    border: 1px solid var(--border-strong);
    border-radius: 8px;
  }
  .replace > :global(:last-child) {
    margin-bottom: 0;
  }
  h4 {
    margin: 0 0 8px;
    font-size: 0.875rem;
    color: var(--ink);
  }
  h4:focus {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
  }
  ol {
    margin: 0 0 8px;
    padding-left: 20px;
  }
  dl {
    display: grid;
    grid-template-columns: auto 1fr;
    gap: 4px 12px;
    margin: 0 0 8px;
  }
  dt {
    font-weight: 600;
  }
  dd {
    margin: 0;
    min-width: 0;
    overflow-wrap: anywhere;
  }
  .choice {
    display: inline-flex;
    align-items: center;
    gap: 8px;
  }
  a {
    display: inline-block;
    padding-block: 3px;
  }
  @media (width <= 760px) {
    a,
    .choice {
      display: inline-flex;
      align-items: center;
      min-height: var(--tap);
    }
  }
</style>
