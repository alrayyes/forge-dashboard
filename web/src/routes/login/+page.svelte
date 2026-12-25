<script lang="ts">
  import { onMount, tick } from "svelte";
  import {
    assertionCredentialToJSON,
    creationCredentialToJSON,
    prepareCreationOptions,
    prepareRequestOptions,
  } from "#lib/webauthn.js";
  import Footer from "#lib/Footer.svelte";
  import ForgeSignInButtons from "#lib/ForgeSignInButtons.svelte";
  import {
    expiredNotice,
    leaveSignIn,
    returnPageName,
    returnPath,
  } from "#lib/data/sign-in.js";
  import {
    ApiError,
    checkRegistration,
    failedRequest,
    loginFailureTracker,
    registrationFailure,
    setupCodeFailure,
    type Registration,
  } from "#lib/login-flow.js";
  import {
    beginForgeSignIn,
    fetchSignInForges,
    forgeSignInProblem,
    signInErrorMessage,
    type SignInForge,
  } from "#lib/login-oauth.js";
  import { SETUP_FORGES, SETUP_LABELS } from "#lib/setup.js";

  // The passkey mark: Material Symbols "passkey", outlined (Apache-2.0),
  // vendored so nothing is fetched. Drawn on a 960px grid.
  const PASSKEY_ICON =
    "M120-160v-94q0-38 19-65t49-41q67-30 128.5-45T440-420q26 0 50.5 2.5T541-410q-5 58 21.5 109.5T640-220v60H120ZM760-13l-60-60v-186q-44-13-72-49.5T600-393q0-58 41-99t99-41q58 0 99 41t41 99q0 45-25.5 80T790-263l50 50-60 60 60 60-80 80ZM440-500q-63 0-106.5-43.5T290-650q0-63 43.5-106.5T440-800q63 0 106.5 43.5T590-650q0 63-43.5 106.5T440-500Zm328.5 115.5Q780-396 780-413t-11.5-28.5Q757-453 740-453t-28.5 11.5Q700-430 700-413t11.5 28.5Q723-373 740-373t28.5-11.5Z";

  // "setup" is a board nobody owns yet, "held" one that another browser is
  // setting up, "code" a reset one that asks this
  // browser for its setup code, "taken" one that somebody else set up while
  // this page was open. The prerendered page can't know, so it starts on the
  // sign-in screen and changes once the server has answered.
  let mode = $state<"login" | "code" | "setup" | "held" | "taken">("login");
  let heldUntil = $state("");
  const heldUntilTime = $derived(
    heldUntil
      ? new Date(heldUntil).toLocaleTimeString([], {
          hour: "2-digit",
          minute: "2-digit",
        })
      : "",
  );

  // Self-registration is only ever open on a board with no owner.
  let registrationOpen = false;
  let wasReset = $state(false);

  let code = $state("");
  let codeProblem = $state("");
  let codePending = $state(false);
  let codeField = $state<HTMLInputElement>();

  // Where signing in leads, and what the card calls it. Read after mount: the
  // prerendered page has no address to read.
  let destination = "/";
  let returningTo = $state<string | null>(null);
  let notice = $state<string | null>(null);

  // The forges the server offers a sign-in for, and what went wrong with the
  // last try: a code the callback sent back, or a begin call that failed.
  let forges = $state<SignInForge[]>([]);
  let forgeProblem = $state("");
  let forgePending = $state<string | null>(null);
  let forgeAlert = $state<HTMLElement>();

  // Outside the (app) route group — no session yet, so none of its
  // shared header/nav chrome applies — but the shared Footer component
  // (version string included) is still rendered on this page too.
  onMount(async () => {
    const { search, origin } = window.location;
    const query = new URLSearchParams(search);
    destination = returnPath(query.get("next"), origin);
    notice = expiredNotice(query.get("expired"));
    returningTo = returnPageName(destination);
    const failed = query.get("error");
    void askRegistration().then((now) => {
      if (now.open) showFirstVisit(now);
    });
    const list = await fetchSignInForges();
    forges = list;
    if (failed) {
      // The alert is set once, after the forge list is back, so it names the
      // forge from the start and a screen reader hears it only once. A list
      // that failed to load leaves the general wording.
      const label = list.find((f) => f.forge === query.get("forge"))?.label;
      forgeProblem = signInErrorMessage(failed, label);
      void focusAfterUpdate(() => forgeAlert);
    }
  });

  // Back from the forge with the page restored from the back-forward cache:
  // the hand-off never finished here, so the card must be usable again.
  function restored(event: PageTransitionEvent) {
    if (event.persisted) forgePending = null;
  }

  async function signInWithForge(forge: SignInForge) {
    forgePending = forge.forge;
    forgeProblem = "";
    try {
      const url = await beginForgeSignIn(
        forge.forge,
        destination === "/" ? null : destination,
      );
      window.location.assign(url);
    } catch (err) {
      forgeProblem = forgeSignInProblem(err, forge.label);
      forgePending = null;
      await focusAfterUpdate(() => forgeAlert);
    }
  }

  async function askRegistration() {
    const now = await checkRegistration();
    registrationOpen = now.open;
    wasReset = now.reset;
    return now;
  }

  function showFirstVisit(now: Registration) {
    if (now.holding) leaveSignIn("/setup");
    else if (now.heldUntil) void showHeld(now.heldUntil);
    else if (now.codeRequired) void showCode();
    else showSetup();
  }

  async function showHeld(until: string) {
    mode = "held";
    heldUntil = until;
    status = "";
    statusKind = "";
    await focusAfterUpdate(() => heading);
  }

  async function checkAgain() {
    const now = await askRegistration();
    if (now.open) showFirstVisit(now);
    else await showLogin();
  }

  async function setUpWith(forge: SignInForge) {
    forgePending = forge.forge;
    status = "";
    statusKind = "";
    try {
      await postJSON("/api/v1/auth/setup-hold", { forge: forge.forge });
      leaveSignIn("/setup");
    } catch (err) {
      forgePending = null;
      if (err instanceof ApiError && err.code === "setup_held") {
        showFirstVisit(await askRegistration());
      } else if (err instanceof ApiError && err.status === 403) {
        mode = "taken";
        await focusAfterUpdate(() => heading);
      } else {
        status = registrationFailure(err);
        statusKind = "error";
        await focusAfterUpdate(() => statusLine);
      }
    }
  }

  async function showCode(problem = "") {
    mode = "code";
    wasReset = true;
    code = "";
    codeProblem = problem;
    status = "";
    statusKind = "";
    await focusAfterUpdate(() => codeField);
  }

  async function submitCode(e: SubmitEvent) {
    e.preventDefault();

    if (codePending) return;
    // Asking the server would use up one of the few tries.
    if (!code.trim()) {
      await showCode("Enter the code first.");
      return;
    }
    codePending = true;
    codeProblem = "";

    try {
      const res = await fetch("/api/v1/auth/setup-code", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ code }),
      });
      if (!res.ok) {
        const errBody = await res.json().catch(() => ({}));
        throw failedRequest(res, "could not check the code", errBody);
      }
      showSetup();
      await focusAfterUpdate(() => registerButton ?? heading);
    } catch (err) {
      await showCode(setupCodeFailure(err));
    } finally {
      codePending = false;
    }
  }

  const nextLoginFailure = loginFailureTracker();

  let loginSubmitting = $state(false);
  let creating = $state(false);

  let status = $state("");
  let statusKind = $state<"" | "error" | "ok">("");

  let passkeysSupported = $state(true);

  let statusLine = $state<HTMLElement>();
  let loginButton = $state<HTMLButtonElement>();
  let registerButton = $state<HTMLButtonElement>();
  let heading = $state<HTMLElement>();

  // The button that was pressed is disabled or gone by now, which would leave
  // keyboard focus on the body. Waits for the card to redraw first.
  async function focusAfterUpdate(target: () => HTMLElement | undefined) {
    await tick();
    target()?.focus();
  }

  async function postJSON(url: string, body: unknown) {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "same-origin",
      body: JSON.stringify(body || {}),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok)
      throw failedRequest(res, `request failed (${res.status})`, data);
    return data;
  }

  async function submitLogin(e: SubmitEvent) {
    e.preventDefault();

    loginSubmitting = true;
    status = "Waiting for your passkey…";
    statusKind = "";

    try {
      const options = await postJSON("/api/v1/auth/login/begin", {});
      const publicKey = prepareRequestOptions(options);
      const assertion = (await navigator.credentials.get({
        publicKey,
      })) as PublicKeyCredential;
      const credentialJSON = assertionCredentialToJSON(assertion);

      const res = await fetch("/api/v1/auth/login/finish", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify(credentialJSON),
      });
      if (!res.ok) {
        const errBody = await res.json().catch(() => ({}));
        throw failedRequest(res, "sign-in failed", errBody);
      }

      status = "Signed in.";
      statusKind = "ok";
      leaveSignIn(destination);
    } catch (err) {
      // The first check may still be in flight or have failed, so ask again
      // before deciding there is nowhere to go.
      let now: Registration | undefined;
      if (err instanceof ApiError && err.status === 404) {
        now = await askRegistration();
      }
      const failure = nextLoginFailure(err, registrationOpen);
      if (
        failure.action === "register" &&
        (now?.codeRequired || now?.holding || now?.heldUntil)
      ) {
        showFirstVisit(now);
      } else if (failure.action === "register") {
        showSetup();
        status = failure.message;
        statusKind = "";
        await focusAfterUpdate(() => registerButton);
      } else {
        status = failure.message;
        statusKind = "error";
        await focusAfterUpdate(() => statusLine);
      }
    } finally {
      loginSubmitting = false;
    }
  }

  async function submitRegister(e: SubmitEvent) {
    e.preventDefault();

    // The button stays focusable while the prompt is open, so a second press
    // is turned away here.
    if (creating) return;
    creating = true;
    status = "";
    statusKind = "";

    try {
      const options = await postJSON("/api/v1/auth/register/begin", {});
      const publicKey = prepareCreationOptions(options);
      const credential = (await navigator.credentials.create({
        publicKey,
      })) as PublicKeyCredential;
      const credentialJSON = creationCredentialToJSON(credential);

      const res = await fetch("/api/v1/auth/register/finish", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify(credentialJSON),
      });
      if (!res.ok) {
        const errBody = await res.json().catch(() => ({}));
        throw failedRequest(res, "registration failed", errBody);
      }

      status = "Passkey created. Signed in.";
      statusKind = "ok";
      // Registration is only open until someone has a passkey, so this person
      // has just become the owner: the one time the setup page opens itself.
      leaveSignIn("/setup");
    } catch (err) {
      // The server answers 403 once the board has an owner, and on a reset
      // board to a browser whose accepted code ran out.
      if (err instanceof ApiError && err.code === "setup_code_required") {
        await showCode(
          "This browser needs a new code. Run the reset command again to get one.",
        );
      } else if (err instanceof ApiError && err.code === "setup_held") {
        showFirstVisit(await askRegistration());
      } else if (err instanceof ApiError && err.status === 403) {
        mode = "taken";
        await focusAfterUpdate(() => heading);
      } else {
        status = registrationFailure(err);
        statusKind = "error";
      }
    } finally {
      creating = false;
    }
  }

  function showSetup() {
    mode = "setup";
    // Setup has its own note about a browser with no passkeys.
    status = "";
    statusKind = "";
  }

  async function showLogin() {
    mode = "login";
    registrationOpen = false;
    await focusAfterUpdate(() => loginButton);
    // An owned board may offer forge sign-ins that an unowned one does not.
    forges = await fetchSignInForges();
  }

  if (typeof window !== "undefined" && !window.PublicKeyCredential) {
    passkeysSupported = false;
    status = "This browser does not support passkeys.";
    statusKind = "error";
  }
</script>

<svelte:window onpageshow={restored} />

<svelte:head>
  <title
    >{mode === "login" || mode === "taken" ? "Sign in" : "Set up"} — Forge Board</title
  >
  <meta
    name="description"
    content="Sign in to Forge Board with a passkey, or register the first one on a new instance."
  />
  <style>
    /* The app's bottom padding makes room for a nav this page lacks. */
    body:has(.auth-wrap) {
      padding-bottom: 0;
    }
    .auth-wrap {
      min-height: 100vh;
      min-height: 100dvh;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      gap: 16px;
      padding: 24px;
    }
    .auth-wrap footer {
      width: 100%;
      max-width: 360px;
    }
    .auth-card {
      width: 100%;
      max-width: 360px;
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: var(--radius);
      box-shadow: var(--shadow);
      padding: 28px 24px;
    }
    .auth-card .brand-mark {
      margin: 0 auto 16px;
    }
    .auth-card h1 {
      font-size: 1.125rem;
      margin: 0 0 4px;
      text-align: center;
    }
    .auth-card p.sub {
      margin: 0 0 22px;
      text-align: center;
      font-size: 0.8125rem;
      color: var(--ink-3);
    }
    .auth-card p.sub:has(+ p.sub) {
      margin-bottom: 8px;
    }
    .auth-actions {
      display: flex;
      flex-direction: column;
      gap: 8px;
      margin-top: 18px;
    }
    .btn {
      font-family: inherit;
      font-size: 0.84375rem;
      font-weight: 500;
      padding: 10px 14px;
      border-radius: 8px;
      border: 1px solid transparent;
      cursor: pointer;
      text-align: center;
    }
    .btn-primary {
      min-height: 44px;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 10px;
      background: var(--accent);
      color: var(--accent-ink);
    }
    .btn-primary:hover {
      filter: brightness(1.05);
    }
    .btn-secondary {
      background: var(--surface-sunken);
      color: var(--ink-2);
      border-color: var(--border-strong);
    }
    .btn-secondary:hover {
      color: var(--ink);
    }
    .btn:disabled {
      opacity: 0.6;
      cursor: not-allowed;
    }
    .btn[aria-disabled="true"] {
      cursor: progress;
    }
    .code-label {
      display: block;
      font-size: 0.8125rem;
      font-weight: 500;
    }
    .code-hint {
      margin: 2px 0 8px;
      font-size: 0.78125rem;
      color: var(--ink-3);
    }
    .code-problem {
      margin: 0 0 8px;
      font-size: 0.78125rem;
      color: var(--critical);
    }
    /* Takes no room while empty. Not display: none, as for .status. */
    .code-problem:empty {
      margin: 0;
    }
    .code-input {
      box-sizing: border-box;
      width: 100%;
      min-height: 44px;
      padding: 10px 12px;
      font-family: var(--mono, ui-monospace, monospace);
      /* 16px: iOS zooms the page into anything smaller. */
      font-size: 1rem;
      color: var(--ink);
      background: var(--surface-sunken);
      border: 1px solid var(--border-strong);
      border-radius: 8px;
    }
    .code-input[aria-invalid="true"] {
      border-color: var(--critical);
    }
    .code-input[aria-invalid="true"]:focus-visible {
      outline: 2px solid var(--critical);
      outline-offset: 2px;
    }
    .auth-note {
      margin: 14px 0 0;
      text-align: center;
      font-size: 0.78125rem;
      color: var(--ink-3);
    }
    .status {
      margin-top: 14px;
      font-size: 0.78125rem;
      text-align: center;
    }
    /* Takes no room while empty. Not display: none: the live region has to be
       there before its text is, or the message is not announced. */
    .status:empty {
      margin: 0;
    }
    .status.error {
      color: var(--critical);
    }
    .status.ok {
      color: var(--good);
    }
  </style>
</svelte:head>

{#snippet passkeyMark()}
  <svg
    viewBox="0 -960 960 960"
    width="20"
    height="20"
    fill="currentColor"
    aria-hidden="true"
  >
    <path d={PASSKEY_ICON} />
  </svg>
{/snippet}

<div class="auth-wrap">
  <main class="auth-card">
    <div class="brand-mark" aria-hidden="true">
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none">
        <circle cx="6" cy="6" r="2.4" stroke="#eef1f6" stroke-width="1.6" />
        <circle cx="6" cy="18" r="2.4" stroke="#eef1f6" stroke-width="1.6" />
        <circle cx="18" cy="12" r="2.4" stroke="#eef1f6" stroke-width="1.6" />
        <path d="M6 8.4V15.6" stroke="#eef1f6" stroke-width="1.6" />
        <path d="M8.2 7.2 15.8 10.8" stroke="#eef1f6" stroke-width="1.6" />
        <path d="M8.2 16.8 15.8 13.2" stroke="#eef1f6" stroke-width="1.6" />
      </svg>
    </div>
    <h1 bind:this={heading} tabindex="-1">
      {#if mode === "setup"}
        Set up Forge Board
      {:else if mode === "held"}
        Setup is open in another browser
      {:else if mode === "code"}
        Enter your setup code
      {:else if mode === "taken"}
        This board already has an owner
      {:else}
        Sign in to Forge Board
      {/if}
    </h1>
    <p class="sub">
      {#if mode === "setup" && wasReset}
        Your settings are still here. Choose how you'll sign in from now on.
      {:else if mode === "setup"}
        Choose how you'll sign in. Whoever finishes this step owns the board.
      {:else if mode === "held"}
        If that's you, carry on there. Otherwise you can start here after {heldUntilTime}.
      {:else if mode === "code"}
        This board was reset. The reset command printed a code on the server
        when it ran.
      {:else if mode === "taken"}
        Someone finished setting it up while this page was open. Sign in if that
        was you.
      {:else}
        Use the passkey on this device, or scan a QR code with your phone.
      {/if}
    </p>
    {#if mode === "login"}
      {#if notice}
        <p class="sub" id="session-ended">{notice}</p>
      {/if}
      {#if returningTo}
        <p class="sub" id="return-to">
          After signing in you'll return to {returningTo}.
        </p>
      {/if}
    {/if}

    {#if mode === "login"}
      <form id="login-form" onsubmit={submitLogin}>
        <div class="auth-actions">
          <button
            type="submit"
            class="btn btn-primary"
            id="login-submit"
            bind:this={loginButton}
            disabled={!passkeysSupported ||
              loginSubmitting ||
              forgePending !== null}
          >
            {@render passkeyMark()}
            Sign in with a passkey
          </button>
        </div>
      </form>
      <ForgeSignInButtons
        {forges}
        pending={forgePending}
        disabled={loginSubmitting}
        onpick={signInWithForge}
      />
    {:else if mode === "code"}
      <form id="setup-code-form" onsubmit={submitCode}>
        <label class="code-label" for="setup-code">Setup code</label>
        <p class="code-hint" id="setup-code-hint">It works once</p>
        <p class="code-problem" id="setup-code-problem" role="alert">
          {codeProblem}
        </p>
        <input
          class="code-input"
          id="setup-code"
          type="text"
          maxlength="64"
          autocomplete="off"
          autocapitalize="characters"
          spellcheck="false"
          bind:value={code}
          bind:this={codeField}
          aria-invalid={codeProblem ? "true" : undefined}
          aria-describedby={codeProblem
            ? "setup-code-hint setup-code-problem"
            : "setup-code-hint"}
        />
        <div class="auth-actions">
          <button
            type="submit"
            class="btn btn-primary"
            aria-disabled={codePending || undefined}
          >
            Continue
          </button>
        </div>
      </form>
    {:else if mode === "setup"}
      <form id="register-form" onsubmit={submitRegister}>
        <div class="auth-actions">
          <button
            type="submit"
            class="btn btn-primary"
            id="register-submit"
            bind:this={registerButton}
            disabled={!passkeysSupported || forgePending !== null}
            aria-disabled={creating || undefined}
            aria-describedby={passkeysSupported ? undefined : "no-passkeys"}
          >
            {@render passkeyMark()}
            {creating ? "Waiting for your passkey…" : "Create a passkey"}
          </button>
        </div>
        {#if !passkeysSupported}
          <p class="auth-note" id="no-passkeys">
            This browser doesn't support passkeys. Use {SETUP_LABELS} instead.
          </p>
        {/if}
      </form>
      <ForgeSignInButtons
        forges={SETUP_FORGES}
        verb="Set up with"
        pending={forgePending}
        disabled={creating}
        onpick={setUpWith}
      />
      <p class="auth-note">
        One is enough. You can add the others later in Settings.
      </p>
    {:else if mode === "held"}
      <div class="auth-actions">
        <button type="button" class="btn btn-secondary" onclick={checkAgain}>
          Check again
        </button>
      </div>
    {:else}
      <div class="auth-actions">
        <button type="button" class="btn btn-primary" onclick={showLogin}>
          Go to sign in
        </button>
      </div>
    {/if}

    {#if forgeProblem}
      <p
        class="status error"
        id="forge-problem"
        bind:this={forgeAlert}
        tabindex="-1"
        role="alert"
      >
        {forgeProblem}
      </p>
    {/if}

    <p
      class={`status${statusKind ? ` ${statusKind}` : ""}`}
      id="status"
      bind:this={statusLine}
      tabindex="-1"
      role="status"
      aria-live="polite"
    >
      {status}
    </p>
  </main>

  <Footer />
</div>
