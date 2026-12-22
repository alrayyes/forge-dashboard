<!--
  The "N hidden" of the hidden pull requests, in the board's header (#841,
  #5896): a switch above 0, plain text at 0. The
  label stays fixed and `aria-pressed` says whether the group is shown, with a
  filled button and a tick as the visible cue (#6513). The page places it
  there; its list is HiddenPanel.
-->
<script lang="ts">
  import type { HiddenPulls } from "./hidden-pulls.svelte.js";

  let {
    hidden,
    view,
  }: { hidden: HiddenPulls; view: "pulls" | "issues" | "releases" | "bots" } =
    $props();
</script>

<!-- Only the Pull requests view lists pull requests that can be hidden: the Bots
     view holds ones that can't (#7345), and Releases offers no hiding (#8131). -->
{#if view === "pulls"}
  <button
    type="button"
    class="hidden-prs-toggle"
    id="hidden-prs-toggle"
    aria-pressed={hidden.open}
    aria-controls="hidden-prs-panel"
    hidden={hidden.count === 0}
    onclick={() => hidden.setOpen(!hidden.open)}
  >
    {hidden.count} hidden
  </button>
  <!-- At 0 it is plain text, and not before the first answer (#5896). -->
  {#if hidden.known && hidden.count === 0}
    <span class="hidden-count" id="hidden-prs-count">0 hidden</span>
  {/if}
{/if}

<style>
  :global(.hidden-prs-toggle):where(*) {
    min-height: 30px;
    padding: 4px 12px;
    font-family: inherit;
    font-size: 0.75rem;
    font-weight: 500;
    color: var(--ink-2);
    background: var(--surface);
    border: 1px dashed var(--border-strong);
    border-radius: 6px;
    cursor: pointer;
  }

  :global(.hidden-prs-toggle:hover):where(*) {
    border-color: var(--ink-3);
  }

  :global(.hidden-prs-toggle[aria-pressed="true"]):where(*) {
    background: var(--accent-tint);
    border: 1px solid var(--accent);
    color: var(--accent-text);
  }

  :global(.hidden-prs-toggle[aria-pressed="true"]::before):where(*) {
    content: "\2713\00a0" / "";
  }

  @media (forced-colors: active) {
    :global(.hidden-prs-toggle[aria-pressed="true"]):where(*) {
      border: 3px solid Highlight;
      padding: 2px 10px;
    }
  }

  :global(.hidden-prs-toggle[hidden]):where(*) {
    display: none;
  }
</style>
