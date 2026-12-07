<!--
  The link to the hidden pull requests, in the board's header (#841). The page
  places it there; its list is HiddenPanel.
-->
<script lang="ts">
  import type { HiddenPulls } from "./hidden-pulls.svelte.js";

  let { hidden }: { hidden: HiddenPulls } = $props();
</script>

<button
  type="button"
  class="hidden-prs-toggle"
  id="hidden-prs-toggle"
  aria-expanded={hidden.open}
  aria-controls="hidden-prs-panel"
  hidden={hidden.count === 0}
  onclick={() => hidden.setOpen(!hidden.open)}
>
  Hidden ({hidden.count})
</button>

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

  :global(.hidden-prs-toggle[hidden]):where(*) {
    display: none;
  }
</style>
