<script lang="ts">
  import type { Snippet } from "svelte";

  // A warning that stays on the card, with the card's warning colours and an
  // icon, so that colour is not the only sign (#7358).
  let { children }: { children: Snippet } = $props();
</script>

<div class="warning-note" role="note">
  <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
    <path
      d="M8 2l6.5 11.5h-13zM8 6.5v3M8 11.2v1"
      fill="none"
      stroke="currentColor"
      stroke-width="1.3"
      stroke-linejoin="round"
    />
  </svg>
  <span>{@render children()}</span>
</div>

<style>
  .warning-note {
    display: flex;
    gap: 8px;
    margin: 0 0 12px;
    padding: 10px 12px;
    border: 1px solid var(--warning);
    border-radius: 8px;
    background: var(--warning-bg);
    color: var(--ink);
  }
  .warning-note svg {
    flex: none;
    margin-top: 2px;
    color: var(--warning);
  }
</style>
