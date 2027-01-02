<script lang="ts">
  import AccountAvatar from "#lib/shell/AccountAvatar.svelte";
  import HelpIcon from "#lib/shell/HelpIcon.svelte";
  import {
    ACCOUNT_HREF,
    type AccountPage,
    type Identity,
    signedInWith,
  } from "#lib/shell/account.js";

  // The header's account button (#8450). A disclosure and not a menu: the
  // panel holds links and a button, reached with Tab. Settings, the audit log
  // and Help are rows here and not icons in the bar (#8491).
  // https://www.w3.org/WAI/ARIA/apg/patterns/disclosure/examples/disclosure-navigation/
  let {
    identity,
    onsignout,
    current = null,
  }: {
    // Null until the session check answers.
    identity: Identity | null;
    onsignout: () => void;
    // The page of this menu that is open, if any.
    current?: AccountPage | null;
  } = $props();

  const id = $props.id();

  let open = $state(false);
  let box = $state<HTMLDivElement>();
  let button = $state<HTMLButtonElement>();

  const holds = (target: EventTarget | null) =>
    target instanceof Node && !!box?.contains(target);

  function onkeydown(e: KeyboardEvent) {
    if (e.key !== "Escape" || !open) return;
    e.preventDefault();
    open = false;
    button?.focus();
  }

  function onfocusout(e: FocusEvent) {
    // A press on the page is onpointerdown's: it names no new focus.
    if (e.relatedTarget && !holds(e.relatedTarget)) open = false;
  }
</script>

<svelte:window
  onpointerdown={(e) => {
    if (open && !holds(e.target)) open = false;
  }}
/>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div class="account-menu" bind:this={box} {onkeydown} {onfocusout}>
  <button
    bind:this={button}
    class={["theme-toggle account-button", { current: current !== null }]}
    id="account-button"
    type="button"
    aria-label={identity ? `Account: ${identity.name}` : "Account"}
    title={identity ? `Account: ${identity.name}` : "Account"}
    aria-expanded={open}
    aria-controls={open ? id : undefined}
    onclick={() => (open = !open)}
  >
    <AccountAvatar name={identity?.name ?? ""} picture={identity?.picture} />
  </button>
  {#if open}
    <!-- Focusable so that a press on its text keeps focus inside, also in
      browsers that don't focus a clicked button. -->
    <div class="account-panel" {id} tabindex="-1">
      {#if identity}
        <div class="account-who">
          <AccountAvatar
            name={identity.name}
            picture={identity.picture}
            size={36}
          />
          <div class="account-words">
            <span class="account-name">{identity.name}</span>
            <span>{identity.login}</span>
            <span>Signed in {signedInWith(identity.kind)}</span>
          </div>
        </div>
      {/if}
      <a
        class="account-row"
        href={ACCOUNT_HREF}
        aria-current={current === "account" ? "page" : undefined}
        onclick={() => (open = false)}
      >
        <svg
          width="16"
          height="16"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          stroke-linecap="round"
          stroke-linejoin="round"
          aria-hidden="true"
        >
          <circle cx="12" cy="8" r="4" /><path d="M4 21a8 8 0 0 1 16 0" />
        </svg>
        Account
      </a>
      <!-- The bell is gone with nothing waiting (#9406); the page is not. -->
      <a
        class="account-row"
        href="/needs-you.html"
        aria-current={current === "needs-you" ? "page" : undefined}
        onclick={() => (open = false)}
      >
        <svg
          width="16"
          height="16"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          stroke-linecap="round"
          stroke-linejoin="round"
          aria-hidden="true"
        >
          <path d="M10.3 21a2 2 0 0 0 3.4 0" /><path
            d="M3.3 15.3A1 1 0 0 0 4 17h16a1 1 0 0 0 .7-1.7C19.4 14 18 12.5 18 8A6 6 0 0 0 6 8c0 4.5-1.4 6-2.7 7.3"
          />
        </svg>
        Needs you
      </a>
      <a
        class="account-row"
        href="/settings.html"
        aria-current={current === "settings" ? "page" : undefined}
        onclick={() => (open = false)}
      >
        <svg
          width="16"
          height="16"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          stroke-linecap="round"
          stroke-linejoin="round"
          aria-hidden="true"
        >
          <circle cx="12" cy="12" r="3" /><path
            d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"
          />
        </svg>
        Settings
      </a>
      <a
        class="account-row"
        href="/audit-log.html"
        aria-current={current === "audit-log" ? "page" : undefined}
        onclick={() => (open = false)}
      >
        <svg
          width="16"
          height="16"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          stroke-linecap="round"
          stroke-linejoin="round"
          aria-hidden="true"
        >
          <path d="M8 6h13M8 12h13M8 18h13" /><path
            d="M3 6h.01M3 12h.01M3 18h.01"
          />
        </svg>
        Audit log
      </a>
      <a
        class="account-row"
        href="/help"
        aria-current={current === "help" ? "page" : undefined}
        onclick={() => (open = false)}
      >
        <HelpIcon size={16} />
        Help
      </a>
      <button class="account-row" type="button" onclick={onsignout}>
        <svg
          width="16"
          height="16"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          stroke-linecap="round"
          stroke-linejoin="round"
          aria-hidden="true"
        >
          <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" /><path
            d="M16 17l5-5-5-5"
          /><path d="M21 12H9" />
        </svg>
        Sign out
      </button>
    </div>
  {/if}
</div>

<style>
  .account-menu {
    position: relative;
    flex: none;
  }
  .account-button[aria-expanded="true"] {
    border-color: var(--accent);
  }
  /* On a page of this menu (#8491): a thicker accent ring. */
  .account-button.current {
    border: 2px solid var(--accent);
  }
  .account-panel {
    position: absolute;
    top: calc(100% + 8px);
    right: 0;
    width: max-content;
    min-width: 16rem;
    max-width: min(20rem, calc(100vw - 32px));
    padding: 4px;
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: 8px;
    box-shadow: 0 8px 24px rgba(0, 0, 0, 0.18);
    text-align: start;
  }
  .account-who {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 10px 12px;
    border-bottom: 1px solid var(--border);
  }
  .account-words {
    display: flex;
    flex-direction: column;
    min-width: 0;
    font-size: 0.8125rem;
    color: var(--ink-2);
    overflow-wrap: anywhere;
  }
  .account-name {
    font-size: 0.875rem;
    font-weight: 600;
    color: var(--ink);
  }
  .account-row {
    box-sizing: border-box;
    width: 100%;
    min-height: 44px;
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 8px 12px;
    border: 0;
    border-radius: 4px;
    background: transparent;
    color: var(--ink);
    font: inherit;
    font-size: 0.875rem;
    text-align: start;
    text-decoration: none;
    cursor: pointer;
  }
  button.account-row {
    border-top: 1px solid var(--border);
  }
  .account-row:hover {
    background: var(--surface-sunken);
  }
  .account-row[aria-current="page"] {
    background: var(--accent-tint);
    color: var(--accent-text);
    font-weight: 600;
  }
  .account-row:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: -2px;
  }
  @media (forced-colors: active) {
    .account-panel {
      border-color: CanvasText;
    }
    .account-button.current {
      border-color: Highlight;
    }
    .account-row[aria-current="page"] {
      outline: 2px solid Highlight;
      outline-offset: -2px;
    }
    .account-row[aria-current="page"]:focus-visible {
      outline-width: 4px;
    }
  }
</style>
