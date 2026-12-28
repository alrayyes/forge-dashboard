<script lang="ts">
  import type { Snippet } from "svelte";

  // A warning the card gives beside a button: the icon, then the words. With a
  // title it is a named group, and its own action goes inside it.
  let {
    children,
    title,
    actions,
  }: { children: Snippet; title?: string; actions?: Snippet } = $props();
  const id = $props.id();
</script>

<div
  class="warning-note"
  role={title ? "group" : "note"}
  aria-labelledby={title ? `${id}-title` : undefined}
>
  <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
    <path
      d="M8 2l6.5 11.5h-13zM8 6.5v3M8 11.2v1"
      fill="none"
      stroke="currentColor"
      stroke-width="1.3"
      stroke-linejoin="round"
    />
  </svg>
  <div class="body">
    {#if title}<strong id={`${id}-title`}>{title}</strong>{/if}
    {@render children()}
    {@render actions?.()}
  </div>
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
  .body {
    flex: 1;
    min-width: 0;
    overflow-wrap: anywhere;
  }
  .body :global(p),
  .body :global(ul) {
    margin: 4px 0 0;
  }
  .body :global(ul) {
    padding-left: 20px;
  }
</style>
