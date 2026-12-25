<script lang="ts">
  import AccountAvatar from "#lib/AccountAvatar.svelte";
  import { ACCOUNT_HREF, type Identity, signedInWith } from "#lib/account.js";

  // The header's account button (#8450). A disclosure and not a menu: the
  // panel holds a link and a button, reached with Tab.
  // https://www.w3.org/WAI/ARIA/apg/patterns/disclosure/examples/disclosure-navigation/
  let {
    identity,
    onsignout,
  }: {
    // Null until the session check answers.
    identity: Identity | null;
    onsignout: () => void;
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
    class="theme-toggle account-button"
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
      <a class="account-row" href={ACCOUNT_HREF} onclick={() => (open = false)}>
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
  .account-row + .account-row {
    border-top: 1px solid var(--border);
  }
  .account-row:hover {
    background: var(--surface-sunken);
  }
  .account-row:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: -2px;
  }
  @media (forced-colors: active) {
    .account-panel {
      border-color: CanvasText;
    }
  }
</style>
