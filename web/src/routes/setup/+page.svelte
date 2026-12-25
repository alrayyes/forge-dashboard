<script lang="ts">
  import { onMount, tick } from "svelte";
  import {
    ForgejoAppGuide,
    ForgejoSignIn,
    GitHubAppCard,
    GitHubSignIn,
    SignInCheck,
    warnForgejoChoices,
    APP_CREATION_ERRORS,
    type CardView,
    takeAppCreation,
    WarningNote,
  } from "#lib/features/connections/index.js";
  import Footer from "#lib/Footer.svelte";
  import LoadFailureActions from "#lib/LoadFailureActions.svelte";
  import {
    awaitsApproval,
    boardHasNothingToRead,
    continueState,
    forgejoAppsUrl,
    forgejoView,
    githubView,
    installationsFailureOver,
    installRows,
    listedInstallations,
    parseSetupQuery,
    readSetupFacts,
    setupErrorMessage,
    setupInstallUrl,
    suspendedLabel,
    type SetupFacts,
  } from "#lib/setup.js";
  import type { Schema } from "#lib/data/api.js";
  import { goToSignIn, leaveSignIn, signOut } from "#lib/data/sign-in.js";
  import { checkRegistration } from "#lib/login-flow.js";

  // Outside the (app) group: this is where a board with nothing linked lands,
  // so none of the dashboard chrome (nav, counts, polling) applies. The server
  // states facts; #lib/setup.ts decides what they mean.
  let facts = $state<SetupFacts | null>(null);
  let loadFailed = $state(false);
  let checking = $state(false);
  let failure = $state("");
  // The callback's code, kept because its wording depends on the facts: for
  // the holder of an unowned board's setup, a cancelled sign-in means there
  // is still no owner (#8479).
  let failedCode = $state("");
  // The account a forge session owns the board with, or "".
  let owner = $state("");
  let releasing = $state(false);
  let installRequested = $state(false);
  let listedBefore = $state.raw<readonly number[] | null>(null);

  let instanceUrl = $state("");
  let clientId = $state("");

  // Signing in to another instance deletes the Forgejo choices stored for the
  // last one (#5364). What is stored may have changed since the page loaded,
  // so it is read again at the moment of asking.
  let check = $state<SignInCheck>();
  const choicesWarning = $derived(
    warnForgejoChoices(facts?.forgejo.choices, instanceUrl, "Signing in to"),
  );
  async function mayAuthorize(): Promise<boolean> {
    try {
      const res = await fetch("/api/v1/setup", {
        headers: { Accept: "application/json" },
      });
      const read = res.ok ? readSetupFacts(await res.json()) : null;
      if (read) facts = read;
    } catch {
      // The choices last read stand.
    }
    await tick();
    return (await check?.ask()) ?? true;
  }
  const appsUrl = $derived(forgejoAppsUrl(instanceUrl));
  // True for a board with no owner, seen by the browser holding its setup:
  // one forge, and signing in there is what makes the owner.
  const holding = $derived(facts?.holding === true);
  // Which forge that is, as the registration status names it.
  let heldForge = $state<"" | "github" | "forgejo">("");
  const heldName = $derived(heldForge === "github" ? "GitHub" : "Forgejo");
  const showGitHub = $derived(!holding || heldForge === "github");
  const showForgejo = $derived(!holding || heldForge === "forgejo");
  const banner = $derived.by(() => {
    if (!failure || failedCode !== "access_denied") return failure;
    if (holding && failure === setupErrorMessage(failedCode)) {
      return `Signing in with ${heldName} was cancelled or denied, so this board has no owner yet. Try step 2 again when you're ready.`;
    }
    // Not said until the facts tell which sentence it is.
    return facts || loadFailed ? failure : "";
  });
  const forgejoSteps = $derived.by(() => {
    if (!holding || !fj) return fj?.steps ?? [];
    return facts?.forgejo.registered
      ? (["done", "current", "upcoming"] as const)
      : (["current", "upcoming", "upcoming"] as const);
  });

  async function readOwner(read: SetupFacts) {
    try {
      const res = await fetch("/api/v1/auth/session", {
        headers: { Accept: "application/json" },
      });
      if (!res.ok) return;
      const session = (await res.json()) as Pick<
        Schema<"SessionUser">,
        "signedInWith"
      >;
      if (session.signedInWith === "GitHub") owner = read.github.account;
      else if (session.signedInWith === "Forgejo" && read.forgejo.linked)
        owner = read.forgejo.account;
      else owner = "";
    } catch {
      // The line is a nicety; the page works without it.
    }
  }

  async function chooseAnotherWay() {
    releasing = true;
    failure = "";
    try {
      const res = await fetch("/api/v1/auth/setup-hold", { method: "DELETE" });
      if (res.ok) {
        leaveSignIn("/login.html");
        return;
      }
      failure = "That did not work. Try again.";
    } catch {
      failure = "That did not work. Try again.";
    }
    releasing = false;
  }

  const gh = $derived(facts ? githubView(facts) : null);
  const fj = $derived(facts ? forgejoView(facts) : null);
  const awaiting = $derived(
    facts
      ? awaitsApproval(installRequested, listedBefore, facts.github)
      : false,
  );
  const rows = $derived(facts ? installRows(facts.github, awaiting) : []);
  const nothingToRead = $derived(
    facts !== null && boardHasNothingToRead(facts, awaiting),
  );
  const next = $derived(facts ? continueState(facts) : null);

  let installHeading = $state<HTMLElement>();
  let appHeading = $state<HTMLElement>();
  // The app card's own read of which app is in use, and whether the owner has
  // just come back from GitHub having created one.
  let appView = $state.raw<CardView | null>(null);
  let created = $state(false);
  const appSaved = $derived(
    gh !== null &&
      appView?.app != null &&
      gh.steps[0] === "done" &&
      gh.steps[1] === "current",
  );

  // A disconnect keeps both, so connecting again needs no typing. What is
  // already typed stays.
  function prefill(saved: SetupFacts["forgejo"]) {
    instanceUrl ||= saved.instanceUrl;
    clientId ||= saved.clientId;
  }

  function apply(read: SetupFacts) {
    facts = read;
    listedBefore = listedInstallations(listedBefore, read.github);
    loadFailed = false;
    // That one failure is over once a read lists them, all saved.
    if (installationsFailureOver(read.github, failure)) failure = "";
    prefill(read.forgejo);
    if (!read.holding && (read.github.account || read.forgejo.account))
      void readOwner(read);
  }

  // False when the board is held but which forge it is for can't be read: a
  // page that guessed would offer the wrong one.
  async function learnHeldForge(read: SetupFacts) {
    if (!read.holding) return true;
    const forge = (await checkRegistration(fetch)).holding;
    if (forge !== "github" && forge !== "forgejo") return false;
    heldForge = forge;
    return true;
  }

  async function load() {
    checking = true;
    const waited = awaiting;
    try {
      const res = await fetch("/api/v1/setup", {
        headers: { Accept: "application/json" },
      });
      if (res.status === 401) {
        goToSignIn();
        return;
      }
      const read = res.ok ? readSetupFacts(await res.json()) : null;
      if (read && (await learnHeldForge(read))) {
        apply(read);
      } else {
        loadFailed = true;
      }
    } catch {
      loadFailed = true;
    } finally {
      checking = false;
    }
    if (created && facts) {
      created = false;
      await tick();
      appHeading?.focus();
    }
    // The notice and its button are gone once the install is found. Leave
    // focus where the news is, not on the body.
    if (waited && !awaiting) {
      await tick();
      if (!document.activeElement || document.activeElement === document.body)
        installHeading?.focus();
    }
  }

  onMount(() => {
    const query = parseSetupQuery(window.location.search);
    // A failed creation is worded by the app card, in step 1, the way Settings
    // words it. The page's banner says every other code.
    if (query.error && !APP_CREATION_ERRORS.includes(query.error))
      failure = setupErrorMessage(query.error);
    failedCode = query.error ?? "";
    created = takeAppCreation();
    installRequested = query.installRequested;
    // Read once, then dropped: the notice is not kept anywhere.
    if (installRequested)
      history.replaceState(history.state, "", window.location.pathname);
    load();
  });

  function repoLine(
    count: number,
    state: "counting" | "none" | "ready" | "blocked",
  ) {
    if (state === "ready") {
      return `${count} ${count === 1 ? "repository" : "repositories"} found`;
    }
    if (state === "counting") return "Counting repositories…";
    if (state === "none") return "No repositories yet";
    return "Repositories show up here once the steps above are done";
  }
</script>

<svelte:head>
  <title>Set up your board — Forge Board</title>
  <meta
    name="description"
    content="Connect GitHub or Forgejo so Forge Board has repositories to show."
  />
  <meta name="robots" content="noindex, nofollow" />
  <style>
    /* The app's bottom padding makes room for a nav this page lacks. */
    body:has(.setup-wrap) {
      padding-bottom: 0;
    }
    .setup-wrap {
      box-sizing: border-box;
      min-height: 100vh;
      min-height: 100dvh;
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 16px;
      padding: 24px 16px;
    }
    .setup-main {
      width: 100%;
      max-width: 720px;
    }
    .setup-main h1 {
      font-size: 1.375rem;
      margin: 8px 0 4px;
    }
    .setup-main .lede {
      margin: 0 0 20px;
      color: var(--ink-2);
      font-size: 0.875rem;
    }
    .setup-card {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: var(--radius);
      box-shadow: var(--shadow);
      padding: 20px;
      margin-bottom: 16px;
    }
    .setup-card h2 {
      font-size: 1.0625rem;
      margin: 0 0 12px;
    }
    .steps {
      list-style: none;
      margin: 0;
      padding: 0;
      display: flex;
      flex-direction: column;
      gap: 14px;
    }
    .step {
      display: grid;
      grid-template-columns: 28px minmax(0, 1fr);
      gap: 12px;
    }
    .step-num {
      width: 28px;
      height: 28px;
      border-radius: 50%;
      border: 1px solid var(--border-strong);
      color: var(--ink-2);
      display: flex;
      align-items: center;
      justify-content: center;
      font-size: 0.8125rem;
      font-weight: 600;
    }
    /* A tint: the step you are on is state, not something to press (#6851). */
    .step[data-state="current"] .step-num {
      background: var(--accent-tint);
      border-color: var(--accent);
      color: var(--accent-text);
    }
    @media (forced-colors: active) {
      .step[data-state="current"] .step-num {
        outline: 2px solid Highlight;
      }
    }
    .step[data-state="done"] .step-num {
      border-color: var(--good);
      color: var(--good);
    }
    .step h3 {
      font-size: 0.9375rem;
      margin: 3px 0 4px;
    }
    .step p,
    .step li,
    .hint {
      margin: 0 0 8px;
      font-size: 0.8125rem;
      color: var(--ink-2);
    }
    .step ul {
      list-style: none;
      margin: 0 0 8px;
      padding: 0;
    }
    .install-row {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 8px;
      padding: 6px 0;
    }
    .badge {
      font-size: 0.75rem;
      font-weight: 600;
      padding: 2px 8px;
      border-radius: 999px;
      border: 1px solid var(--border-strong);
      color: var(--ink-2);
    }
    .badge.connected {
      border-color: var(--good);
      color: var(--good);
    }
    .badge.suspended {
      border-color: var(--critical);
      color: var(--critical);
    }
    .setup-main code {
      font-family: var(--mono, ui-monospace, monospace);
      font-size: 0.78125rem;
      overflow-wrap: anywhere;
      background: var(--surface-sunken);
      padding: 1px 5px;
      border-radius: 4px;
    }
    .btn-small {
      min-height: 28px;
      padding: 4px 10px;
      font-size: 0.78125rem;
    }
    .problem:focus {
      outline: 2px solid var(--critical);
      outline-offset: 2px;
    }
    .setup-main a {
      color: var(--accent);
    }
    .setup-main a.btn-primary {
      color: var(--accent-ink);
    }
    .setup-main a.btn-secondary {
      color: var(--ink);
    }
    .field {
      display: flex;
      flex-direction: column;
      gap: 4px;
      margin-bottom: 10px;
    }
    .field label {
      font-size: 0.8125rem;
      font-weight: 500;
    }
    .field input {
      font: inherit;
      width: 100%;
      min-width: 0;
      box-sizing: border-box;
      font-size: 0.875rem;
      padding: 8px 10px;
      border: 1px solid var(--control-border);
      border-radius: 8px;
      background: var(--surface);
      color: var(--ink);
      min-height: 36px;
    }
    /* Step 1 holds the GitHub App card. Its number and heading share a row,
       and the body sits under the heading, or under the whole row on a phone,
       where the form needs the width (#5343). */
    .step.wide h3 {
      grid-column: 2;
      align-self: center;
      margin: 0;
    }
    .step-body {
      grid-column: 2;
      min-width: 0;
    }
    @media (width <= 760px) {
      .step.wide .step-body {
        grid-column: 1 / -1;
      }
    }
    .step h3:focus {
      outline: 2px solid var(--accent);
      outline-offset: 2px;
    }
    .saved-line {
      font-weight: 600;
      color: var(--ink);
    }
    .saved-line:empty {
      margin: 0;
    }
    /* What the app card draws, which Settings styles on its own page. */
    .app-card .field-hint,
    .app-card .note,
    .app-card .choice-row .hint {
      margin: 4px 0 0;
      font-size: 0.75rem;
      color: var(--ink-2);
    }
    .app-card .pattern-error {
      color: var(--critical);
      font-size: 0.78125rem;
      margin: 6px 0 0;
    }
    .app-card .choice-row {
      margin-bottom: 12px;
    }
    .app-card ul {
      list-style: disc;
      padding-left: 20px;
    }
    /* A link alone on its line is a touch target of its own (24px). */
    .app-card p > a:only-child {
      display: inline-flex;
      align-items: center;
      min-height: 24px;
    }
    .app-card .done:empty {
      margin: 0;
    }
    .btn {
      font-family: inherit;
      font-size: 0.84375rem;
      font-weight: 500;
      padding: 8px 14px;
      min-height: 36px;
      border-radius: 8px;
      border: 1px solid transparent;
      cursor: pointer;
      text-decoration: none;
      display: inline-flex;
      align-items: center;
    }
    .btn-primary {
      background: var(--accent);
      color: var(--accent-ink);
    }
    .btn-secondary {
      background: var(--surface-sunken);
      color: var(--ink);
      border-color: var(--border-strong);
    }
    .btn[aria-disabled="true"],
    .btn:disabled {
      opacity: 0.6;
      cursor: not-allowed;
    }
    .actions {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
    }
    .problem {
      color: var(--critical);
      font-size: 0.8125rem;
      margin: 0 0 10px;
    }
    .failure {
      background: var(--critical-bg);
      color: var(--critical);
      border: 1px solid var(--critical);
      border-radius: 8px;
      padding: 10px 12px;
      margin: 0 0 16px;
      font-size: 0.8125rem;
    }
    .setup-foot {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 12px;
    }
    .setup-foot .hint {
      flex: 1 1 200px;
      margin: 0;
    }
    .setup-foot .spacer {
      flex: 1 1 auto;
    }
    .setup-wrap footer {
      width: 100%;
      max-width: 720px;
    }
  </style>
</svelte:head>

<div class="setup-wrap">
  <main class="setup-main">
    <h1>Set up your board</h1>
    <p class="lede">
      {#if holding}
        Sign in with {heldName} in step 2 and this board is yours. You'll sign in
        with that account from now on.
      {:else}
        Connect GitHub, Forgejo, both or neither. The board shows the
        repositories of whatever you connect.
      {/if}
    </p>

    {#if owner}
      <p class="hint">Signed in as {owner}. You own this board.</p>
    {/if}

    {#if banner}
      <p class="failure" role="alert">{banner}</p>
    {/if}

    {#if loadFailed}
      <p class="problem" role="alert">The setup details could not be loaded.</p>
      {#snippet retryButton()}
        <button type="button" class="btn btn-secondary" onclick={load}>
          Try again
        </button>
      {/snippet}
      <LoadFailureActions
        failure={{ error: "The setup details could not be loaded." }}
        retry={retryButton}
        copyClass="btn btn-secondary"
      />
    {/if}

    {#if facts && gh && fj && next}
      {#if showGitHub}
        <section class="setup-card" aria-labelledby="github-heading">
          <h2 id="github-heading">GitHub</h2>
          <ol class="steps">
            <li
              class="step wide"
              data-state={gh.steps[0]}
              aria-current={gh.steps[0] === "current" ? "step" : undefined}
            >
              <span class="step-num" aria-hidden="true">1</span>
              <h3 tabindex="-1" bind:this={appHeading}>
                Set up the GitHub App
              </h3>
              <div class="step-body app-card">
                <p class="saved-line" aria-live="polite">
                  {#if appSaved}
                    App saved. Now {holding
                      ? "sign in with GitHub"
                      : "link your GitHub account"}.
                  {/if}
                </p>
                <GitHubAppCard
                  embedded
                  locked={holding}
                  onheading={() => appHeading?.focus()}
                  onapp={(view) => (appView = view)}
                  onchange={load}
                />
              </div>
            </li>
            <li
              class="step"
              data-state={gh.steps[1]}
              aria-current={gh.steps[1] === "current" ? "step" : undefined}
            >
              <span class="step-num" aria-hidden="true">2</span>
              <div>
                <h3>
                  {holding ? "Sign in with GitHub" : "Link your GitHub account"}
                </h3>
                {#if gh.steps[1] === "done"}
                  <p>
                    Linked{#if facts.github.account}{" "}as
                      <strong>{facts.github.account}</strong>{/if}.
                  </p>
                {:else if gh.steps[0] === "done"}
                  <p>
                    {#if holding}
                      This makes you the owner. The board also uses this account
                      to find where you install the app.
                    {:else}
                      The board uses it to find where you install the app.
                      Signing in to the board with GitHub is optional: it stays
                      off until you allow it in Account.
                    {/if}
                  </p>
                  <GitHubSignIn
                    label={holding ? "Sign in with GitHub" : "Link GitHub"}
                    busyLabel={holding ? "Signing in…" : "Linking…"}
                    onstart={() => (failure = "")}
                    onfail={(message) => (failure = message)}
                  />
                {:else}
                  <p>Do this after step 1.</p>
                {/if}
              </div>
            </li>
            <li
              class="step"
              data-state={gh.steps[2]}
              aria-current={gh.steps[2] === "current" ? "step" : undefined}
            >
              <span class="step-num" aria-hidden="true">3</span>
              <div>
                <h3 tabindex="-1" bind:this={installHeading}>
                  Install the app
                </h3>
                {#if rows.length > 0}
                  <ul>
                    {#each rows as row (row.key)}
                      <li class="install-row">
                        <strong>{row.account}</strong>
                        {#if row.state === "connected"}
                          <span class="badge connected">Connected</span>
                        {:else if row.state === "suspended"}
                          <span class="badge suspended">
                            {suspendedLabel(
                              facts.github.installationsUnavailable,
                            )}
                          </span>
                        {:else if row.state === "waiting"}
                          <span class="badge">Waiting for owner approval</span>
                          <button
                            type="button"
                            class="btn btn-secondary"
                            disabled={checking}
                            onclick={load}
                            aria-label={`Check again for ${row.account}`}
                          >
                            Check again
                          </button>
                        {:else}
                          <span class="badge">Not installed</span>
                        {/if}
                      </li>
                    {/each}
                  </ul>
                {/if}
                {#if awaiting}
                  <p>After an owner approves it, press Check again.</p>
                {/if}
                {#if rows.some((r) => r.state === "suspended")}
                  <p>
                    The board does not read a suspended installation. Unsuspend
                    it on GitHub.
                  </p>
                {/if}
                {#if facts.github.installationsUnavailable}
                  <p>
                    Your installations could not be read from GitHub just now.
                  </p>
                {/if}
                {#if nothingToRead}
                  <WarningNote title="The board has nothing to read yet">
                    <p>
                      Install the app on the account or organization whose
                      repositories you want on the board.
                    </p>
                  </WarningNote>
                {/if}
                {#if gh.steps[2] !== "done" && gh.steps[1] === "done"}
                  <div class="actions">
                    <a
                      class="btn btn-primary"
                      href={setupInstallUrl(facts.github.installUrl)}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      Install on GitHub (opens in a new tab)
                    </a>
                    <button
                      type="button"
                      class="btn btn-secondary"
                      disabled={checking}
                      onclick={load}
                    >
                      Check again
                    </button>
                  </div>
                {:else if gh.steps[2] !== "done"}
                  <p>Do this after step 2.</p>
                {/if}
              </div>
            </li>
            <li
              class="step"
              data-state={gh.steps[3]}
              aria-current={gh.steps[3] === "current" ? "step" : undefined}
            >
              <span class="step-num" aria-hidden="true">4</span>
              <div>
                <h3>Repositories</h3>
                <p>{repoLine(facts.github.repositoryCount, gh.repos)}</p>
                {#if gh.repos === "none"}
                  <p role="alert">
                    The app can see none of them yet. Give it access to some on
                    GitHub, then check again.
                  </p>
                  <div class="actions">
                    <a
                      class="btn btn-secondary"
                      href={setupInstallUrl(facts.github.installUrl)}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      Manage access on GitHub (opens in a new tab)
                    </a>
                    <button
                      type="button"
                      class="btn btn-secondary"
                      disabled={checking}
                      onclick={load}
                    >
                      Check again
                    </button>
                  </div>
                {/if}
              </div>
            </li>
          </ol>
        </section>
      {/if}

      {#if showForgejo}
        <section class="setup-card" aria-labelledby="forgejo-heading">
          <h2 id="forgejo-heading">Forgejo</h2>
          <ol class="steps">
            <li
              class="step"
              data-state={forgejoSteps[0]}
              aria-current={forgejoSteps[0] === "current" ? "step" : undefined}
            >
              <span class="step-num" aria-hidden="true">1</span>
              <div>
                <h3>Register an OAuth app on your Forgejo</h3>
                {#if forgejoSteps[0] === "done"}
                  <p>Registered.</p>
                {:else}
                  <ForgejoAppGuide
                    {appsUrl}
                    redirectUri={facts.forgejo.redirectUri}
                    scopes={facts.forgejo.scopes}
                    hint="Enter your instance address below to get a link to its applications page."
                  />
                {/if}
              </div>
            </li>
            <li
              class="step"
              data-state={forgejoSteps[1]}
              aria-current={forgejoSteps[1] === "current" ? "step" : undefined}
            >
              <span class="step-num" aria-hidden="true">2</span>
              <div>
                <h3>
                  {holding
                    ? "Sign in with Forgejo"
                    : "Link your Forgejo account"}
                </h3>
                {#if holding}
                  <p>
                    This makes you the owner. The board also reads your Forgejo
                    repositories with this account.
                  </p>
                {/if}
                {#if forgejoSteps[1] === "done"}
                  <p>
                    Linked{#if facts.forgejo.account}{" "}as
                      <strong>{facts.forgejo.account}</strong>{/if}. The board
                    reads your Forgejo repositories with this account.
                  </p>
                {:else}
                  {#if !holding}
                    <p>
                      Forgejo has no App, so the board reads your repositories
                      with this account. Signing in to the board with it is
                      optional: it stays off until you allow it in Account.
                    </p>
                  {/if}
                  <ForgejoSignIn
                    asForm
                    bind:instanceUrl
                    bind:clientId
                    label={holding ? "Sign in with Forgejo" : "Link Forgejo"}
                    busyLabel={holding ? "Signing in…" : "Linking…"}
                    confirm={mayAuthorize}
                    onstart={() => (failure = "")}
                  />
                  <SignInCheck
                    bind:this={check}
                    forge="forgejo"
                    warnings={choicesWarning}
                  />
                {/if}
              </div>
            </li>
            <li
              class="step"
              data-state={forgejoSteps[2]}
              aria-current={forgejoSteps[2] === "current" ? "step" : undefined}
            >
              <span class="step-num" aria-hidden="true">3</span>
              <div>
                <h3>Repositories</h3>
                <p>{repoLine(facts.forgejo.repositoryCount, fj.repos)}</p>
                {#if fj.repos === "none"}
                  <button
                    type="button"
                    class="btn btn-secondary"
                    disabled={checking}
                    onclick={load}
                  >
                    Check again
                  </button>
                {/if}
              </div>
            </li>
          </ol>
        </section>
      {/if}
    {:else if !loadFailed}
      <p class="hint" role="status">Loading…</p>
    {/if}

    <!-- One row whatever the details say, so nobody waits for them to get to
         the board, and focus stays put when they arrive. -->
    <div class="setup-foot">
      {#if holding}
        <button
          type="button"
          class="btn btn-secondary"
          disabled={releasing}
          onclick={chooseAnotherWay}
        >
          Choose another way
        </button>
        <p class="hint">
          While you're here, nobody else can set up this board. That lasts an
          hour, then what you entered is deleted.
        </p>
      {:else}
        <a
          class={["btn", next?.enabled ? "btn-primary" : "btn-secondary"]}
          href="/"
          aria-describedby={next && !next.enabled ? "skip-hint" : undefined}
        >
          {next?.enabled ? "Continue" : "Skip for now"}
        </a>
        {#if next}
          <p class="hint" id="skip-hint">{next.hint}</p>
        {:else}
          <span class="spacer"></span>
        {/if}
        <button type="button" class="btn btn-secondary" onclick={signOut}>
          Sign out
        </button>
      {/if}
    </div>
  </main>

  <Footer />
</div>
