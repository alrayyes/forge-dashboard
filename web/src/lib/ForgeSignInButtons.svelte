<script lang="ts">
  import { signInIconPath } from "./features/connections/index.js";
  import type { SignInForge } from "./login-oauth.js";

  // One secondary button per forge the server offers, under an "or" divider.
  // The label and icon id come from the server: nothing here knows a forge.
  let {
    forges,
    pending = null,
    disabled = false,
    verb = "Sign in with",
    onpick,
  }: {
    forges: SignInForge[];
    pending?: string | null;
    disabled?: boolean;
    // What the button says before the forge's name.
    verb?: string;
    onpick: (forge: SignInForge) => void;
  } = $props();
</script>

{#if forges.length > 0}
  <div class="forge-signin">
    <div class="or" role="separator" aria-label="or">
      <span aria-hidden="true">or</span>
    </div>
    <div class="forge-buttons">
      {#each forges as forge (forge.forge)}
        <button
          type="button"
          class="btn"
          disabled={disabled || pending !== null}
          aria-busy={pending === forge.forge}
          onclick={() => onpick(forge)}
        >
          <svg
            viewBox="0 0 24 24"
            width="20"
            height="20"
            fill="currentColor"
            aria-hidden="true"
          >
            <path d={signInIconPath(forge.icon)} />
          </svg>
          {verb}
          {forge.label}
        </button>
      {/each}
    </div>
  </div>
{/if}

<style>
  .forge-signin {
    margin-top: 18px;
  }
  .or {
    display: flex;
    align-items: center;
    gap: 12px;
    color: var(--ink-3);
    font-size: 0.78125rem;
  }
  .or::before,
  .or::after {
    content: "";
    flex: 1;
    border-top: 1px solid var(--border);
  }
  .forge-buttons {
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
    border: 1px solid var(--border-strong);
    background: var(--surface-sunken);
    color: var(--ink-2);
    cursor: pointer;
    min-height: 44px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 10px;
  }
  .btn:hover {
    color: var(--ink);
  }
  .btn:disabled {
    opacity: 0.6;
    cursor: not-allowed;
  }
</style>
