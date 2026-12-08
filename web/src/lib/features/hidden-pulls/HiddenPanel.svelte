<!--
  What hiding a pull request says and the list of the hidden ones (#841). Words
  carry the meaning; targets are at least 30px tall like the row's own actions.
  A new message and a newly read list are drawn anew, so each is said again.
-->
<script lang="ts">
  import { comesBack, nameOf } from "../../hidden-pull-requests.js";
  import type { HiddenPull, HiddenPulls } from "./hidden-pulls.svelte.js";

  let { hidden }: { hidden: HiddenPulls } = $props();

  const idOf = (pr: HiddenPull) =>
    `hidden-pr-${pr.forge}-${pr.repo}-${pr.number}`;
</script>

<p class="hide-status" id="hide-status" role="status" hidden={!hidden.status}>
  {#key hidden.status}
    {#if hidden.status}
      <span class="hide-status-text">{hidden.status.text}</span>
      {#if hidden.status.undo}
        <button
          type="button"
          class="hide-status-undo"
          onclick={hidden.status.undo}
        >
          Undo
        </button>
      {/if}
    {/if}
  {/key}
</p>
<div
  class="hidden-prs-panel"
  id="hidden-prs-panel"
  role="region"
  aria-label="Hidden pull requests"
  hidden={!hidden.open}
>
  <ul class="hidden-prs-list" id="hidden-prs-list">
    {#key hidden.list}
      {#each hidden.list as pr (pr)}
        <li class="hidden-prs-item">
          <button
            type="button"
            class="hidden-prs-name"
            id={idOf(pr)}
            aria-haspopup="dialog"
            onclick={() => hidden.show(pr, idOf(pr))}
          >
            {pr.repo} #{pr.number}
            {pr.title}
          </button>
          <span class="hidden-prs-when">{comesBack(pr.hiddenUntil)}</span>
          <button
            type="button"
            class="hidden-prs-restore"
            aria-label="Restore {nameOf(pr)}"
            onclick={() => void hidden.restore(pr)}
          >
            Restore
          </button>
        </li>
      {/each}
    {/key}
  </ul>
</div>

<style>
  :global(.hide-status):where(*) {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 12px;
    margin: 0 0 12px;
    padding: 8px 12px;
    border: 1px solid var(--border);
    border-radius: var(--radius);
    background: var(--surface-sunken);
    font-size: 0.8125rem;
    color: var(--ink);
  }

  :global(.hide-status[hidden]):where(*) {
    display: none;
  }

  :global(.hide-status-undo):where(*),
  :global(.hidden-prs-restore):where(*) {
    min-height: 30px;
    padding: 4px 12px;
    font-family: inherit;
    font-size: 0.75rem;
    font-weight: 500;
    color: var(--ink);
    background: var(--surface);
    border: 1px solid var(--border-strong);
    border-radius: 6px;
    cursor: pointer;
  }

  :global(.hidden-prs-panel):where(*) {
    margin: 0 0 12px;
    border: 1px solid var(--border);
    border-radius: var(--radius);
    background: var(--surface);
  }

  :global(.hidden-prs-panel[hidden]):where(*) {
    display: none;
  }

  :global(.hidden-prs-list):where(*) {
    list-style: none;
    margin: 0;
    padding: 0;
  }

  :global(.hidden-prs-item):where(*) {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 4px 16px;
    padding: 10px 14px;
    font-size: 0.8125rem;
  }

  :global(.hidden-prs-item + .hidden-prs-item):where(*) {
    border-top: 1px solid var(--border);
  }

  :global(.hidden-prs-name):where(*) {
    flex: 1 1 260px;
    min-width: 0;
    min-height: 30px;
    padding: 4px 0;
    overflow-wrap: anywhere;
    font: inherit;
    text-align: left;
    text-decoration: underline;
    text-underline-offset: 3px;
    color: var(--ink);
    background: none;
    border: 0;
    cursor: pointer;
  }

  :global(.hidden-prs-when):where(*) {
    color: var(--ink-2);
    font-size: 0.75rem;
  }
</style>
