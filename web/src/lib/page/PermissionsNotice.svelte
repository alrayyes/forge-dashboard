<script lang="ts">
  // One notice per account that has not accepted some of the app's
  // permissions, naming all of them at once (#8044).
  import {
    acceptHref,
    permissionsIntro,
    type UnacceptedAccount,
  } from "#lib/data/unaccepted-permissions.js";

  let {
    account,
    ondismiss,
  }: {
    account: UnacceptedAccount;
    ondismiss: () => void;
  } = $props();

  const intro = $derived(permissionsIntro(account));
  const titleId = $props.id();
</script>

<section
  class="mb-banner permissions-notice"
  aria-labelledby={titleId}
  data-testid="permissions-notice"
>
  <h2 id={titleId}>Some things can't be read yet</h2>
  <p>Everything else on the board works.</p>
  <p><strong>{account.account}</strong> {intro.lead} {intro.list}</p>
  <div class="permissions-actions">
    <a
      class="permissions-action"
      href={acceptHref(account)}
      target={account.url ? "_blank" : undefined}
      rel={account.url ? "noopener noreferrer" : undefined}
    >
      Review permissions
      <span class="sr-only">
        for {account.account}{account.url ? " (opens in a new tab)" : ""}
      </span>
    </a>
    <button type="button" class="permissions-action" onclick={ondismiss}>
      Not now
    </button>
  </div>
</section>

<style>
  .permissions-notice {
    flex-direction: column;
    gap: 6px;
  }
  .permissions-notice h2 {
    margin: 0;
    font-size: 0.875rem;
  }
  .permissions-actions {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    margin-top: 4px;
  }
  .permissions-action {
    display: inline-flex;
    align-items: center;
    min-height: 32px;
    padding: 0 12px;
    border: 1px solid var(--control-border);
    border-radius: 8px;
    background: var(--surface);
    color: var(--ink);
    font: inherit;
    font-size: 0.8125rem;
    text-decoration: none;
    cursor: pointer;
  }
  .permissions-action:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 1px;
  }
  @media (width <= 760px) {
    .permissions-action {
      min-height: 44px;
    }
  }
</style>
