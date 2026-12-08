<script lang="ts">
  import { onMount, tick } from "svelte";
  import {
    assertionCredentialToJSON,
    creationCredentialToJSON,
    prepareCreationOptions,
    prepareRequestOptions,
  } from "#lib/webauthn.js";
  import Footer from "#lib/Footer.svelte";
  import {
    expiredNotice,
    leaveSignIn,
    returnPageName,
    returnPath,
  } from "#lib/data/sign-in.js";
  import {
    ApiError,
    checkRegistrationOpen,
    failedRequest,
    loginFailureTracker,
    registrationFailure,
  } from "#lib/login-flow.js";

  let mode = $state<"login" | "register">("login");

  // Self-registration is only ever open on a fresh instance (zero
  // registered users). registration-status tells this page that, so the
  // "Register a new passkey instead" button only shows once the server has
  // confirmed it, not by default.
  let registrationOpen = $state(false);

  // Where signing in leads, and what the card calls it. Read after mount: the
  // prerendered page has no address to read.
  let destination = "/";
  let returningTo = $state<string | null>(null);
  let notice = $state<string | null>(null);

  // Outside the (app) route group — no session yet, so none of its
  // shared header/nav chrome applies — but the shared Footer component
  // (version string included) is still rendered on this page too, same
  // as before footer.js's own injection was retired.
  onMount(async () => {
    const { search, origin } = window.location;
    const query = new URLSearchParams(search);
    destination = returnPath(query.get("next"), origin);
    notice = expiredNotice(query.get("expired"));
    returningTo = returnPageName(destination);
    registrationOpen = await checkRegistrationOpen();
  });

  const nextLoginFailure = loginFailureTracker();

  let loginSubmitting = $state(false);
  let registerSubmitting = $state(false);

  let status = $state("");
  let statusKind = $state<"" | "error" | "ok">("");

  let passkeysSupported = $state(true);

  let statusLine = $state<HTMLElement>();
  let loginButton = $state<HTMLButtonElement>();
  let registerButton = $state<HTMLButtonElement>();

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
      if (err instanceof ApiError && err.status === 404) {
        registrationOpen = await checkRegistrationOpen();
      }
      const failure = nextLoginFailure(err, registrationOpen);
      if (failure.action === "register") {
        mode = "register";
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

    registerSubmitting = true;
    status = "Follow your browser or device prompt to create a passkey…";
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
      leaveSignIn(destination);
    } catch (err) {
      status = registrationFailure(err);
      statusKind = "error";
      await focusAfterUpdate(() => statusLine);
    } finally {
      registerSubmitting = false;
    }
  }

  function showRegister() {
    mode = "register";
    status = "";
    statusKind = "";
    void focusAfterUpdate(() => registerButton);
  }

  function showLogin() {
    mode = "login";
    status = "";
    statusKind = "";
    void focusAfterUpdate(() => loginButton);
  }

  if (typeof window !== "undefined" && !window.PublicKeyCredential) {
    passkeysSupported = false;
    status = "This browser does not support passkeys.";
    statusKind = "error";
  }
</script>

<svelte:head>
  <title>Sign in — Forge Board</title>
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
    .status {
      margin-top: 14px;
      font-size: 0.78125rem;
      text-align: center;
      min-height: 1.4em;
    }
    .status.error {
      color: var(--critical);
    }
    .status.ok {
      color: var(--good);
    }
  </style>
</svelte:head>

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
    <h1>Forge Board</h1>
    <p class="sub">Sign in with a passkey — no password, ever.</p>
    {#if notice}
      <p class="sub" id="session-ended">{notice}</p>
    {/if}
    {#if returningTo}
      <p class="sub" id="return-to">
        After signing in you'll return to {returningTo}.
      </p>
    {/if}

    {#if mode === "login"}
      <form id="login-form" onsubmit={submitLogin}>
        <div class="auth-actions">
          <button
            type="submit"
            class="btn btn-primary"
            id="login-submit"
            bind:this={loginButton}
            disabled={!passkeysSupported || loginSubmitting}
          >
            Sign in with a passkey
          </button>
          {#if registrationOpen}
            <button
              type="button"
              class="btn btn-secondary"
              id="show-register"
              disabled={!passkeysSupported}
              onclick={showRegister}
            >
              Register a new passkey instead
            </button>
          {/if}
        </div>
      </form>
    {:else}
      <form id="register-form" onsubmit={submitRegister}>
        <div class="auth-actions">
          <button
            type="submit"
            class="btn btn-primary"
            id="register-submit"
            bind:this={registerButton}
            disabled={registerSubmitting}
          >
            Create passkey
          </button>
          <button
            type="button"
            class="btn btn-secondary"
            id="show-login"
            onclick={showLogin}
          >
            Back to sign in
          </button>
        </div>
      </form>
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
