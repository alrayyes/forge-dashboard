<!--
@component
The frame Rebase all and Rerun failed checks share: a dialog named by its
heading, and the styles of what the two draw in it.
-->
<script lang="ts">
  import type { Snippet } from "svelte";

  let {
    name,
    extraClass = "",
    element = $bindable(),
    onclose,
    children,
  }: {
    name: "rebase-all" | "rerun-all";
    extraClass?: string;
    element?: HTMLDialogElement;
    onclose: () => void;
    children: Snippet;
  } = $props();
</script>

<dialog
  bind:this={element}
  id="{name}-dialog"
  class={["rebase-all-dialog", extraClass]}
  aria-labelledby="{name}-title"
  {onclose}
>
  {@render children()}
</dialog>

<style>
  /* Global, as the elements are drawn by the two components that use this. */
  :global {
    .rebase-all-actions button {
      min-height: 44px;
      padding: 6px 14px;
      font-family: inherit;
      font-size: 0.8125rem;
      font-weight: 600;
      color: var(--ink);
      background: var(--surface);
      border: 1px solid var(--border-strong);
      border-radius: 6px;
      cursor: pointer;
    }
    #rebase-all-confirm,
    #rerun-all-confirm {
      color: var(--accent-ink);
      background: var(--accent);
      border-color: var(--accent);
    }
    #rebase-all-confirm[aria-disabled="true"] {
      cursor: default;
      opacity: 0.7;
    }
    .rebase-all-dialog::backdrop {
      background: var(--backdrop);
    }
    .rebase-all-dialog {
      width: min(32rem, calc(100vw - 32px));
      max-height: calc(100vh - 32px);
      padding: 16px;
      color: var(--ink);
      background: var(--surface);
      border: 1px solid var(--border-strong);
      border-radius: var(--radius);
    }
    .rebase-all-dialog h2 {
      margin: 0 0 8px;
      font-size: 1rem;
    }
    .rebase-all-dialog p {
      margin: 0 0 12px;
      font-size: 0.8125rem;
      color: var(--ink-2);
    }
    .rebase-all-list {
      max-height: 40vh;
      margin: 0 0 12px;
      padding: 2px 4px;
      overflow-y: auto;
      list-style: none;
      font-size: 0.8125rem;
    }
    .rebase-all-list:focus-visible {
      outline-offset: -2px;
    }
    .rebase-all-item {
      padding: 4px 0;
      overflow-wrap: anywhere;
    }
    .rebase-all-left-out[hidden] {
      display: none;
    }
    .rebase-all-left-out h3,
    .rerun-all-dialog h3 {
      margin: 0 0 4px;
      font-size: 0.8125rem;
      color: var(--ink-2);
    }
    .rebase-all-why {
      display: block;
      color: var(--ink-2);
    }
    .rebase-all-actions {
      display: flex;
      justify-content: flex-end;
      gap: 8px;
    }
    .rebase-all-dialog .rebase-all-hint {
      margin: 12px 0 0;
      font-size: 0.75rem;
      color: var(--ink-3);
    }

    /* Rerun failed checks (all), on the Pull requests and Bots pages (#3236). */
    .rerun-all-result {
      margin: 0 0 12px;
      padding: 0;
      list-style: none;
      font-size: 0.8125rem;
      color: var(--ink-2);
      overflow-wrap: anywhere;
    }
    .rerun-all-result[hidden] {
      display: none;
    }
  }
</style>
