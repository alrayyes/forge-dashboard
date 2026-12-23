<!--
  The "N hidden" of the hidden pull requests, in the board's header (#841,
  #5896): a toggle button above 0, plain text at 0. The
  label stays fixed and `aria-pressed` says whether the group is shown, with a
  filled button and a tick as the visible cue (#6513). The page places it
  there; its list is HiddenPanel.
-->
<script lang="ts">
  import FilterToggle from "#lib/ui/FilterToggle.svelte";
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
  <FilterToggle
    id="hidden-prs-toggle"
    pressed={hidden.open}
    aria-controls="hidden-prs-panel"
    hidden={hidden.count === 0}
    onclick={() => hidden.setOpen(!hidden.open)}
  >
    {hidden.count} hidden
  </FilterToggle>
  <!-- At 0 it is plain text, and not before the first answer (#5896). -->
  {#if hidden.known && hidden.count === 0}
    <span class="hidden-count" id="hidden-prs-count">0 hidden</span>
  {/if}
{/if}
