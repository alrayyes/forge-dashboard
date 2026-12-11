<script lang="ts">
  import { tick } from "svelte";
  import type { EmptyCause, EmptyView } from "./empty-results.js";

  // The message over a list the filters emptied (#6126): what is set, one
  // button per filter that undoes only that filter, and a status region that
  // says it once when the list empties. Nothing here picks for the reader or
  // moves focus until a button is pressed.
  let { id, empty, view }: { id?: string; empty: boolean; view: EmptyView } =
    $props();

  async function reset(cause: EmptyCause) {
    cause.clear();
    await tick();
    cause.focus?.()?.focus();
  }
</script>

<div class="no-results" {id} hidden={!empty}>
  <p>{view.text}</p>
  {#if view.resets.length > 0}
    <div class="no-results-resets">
      {#each view.resets as cause (cause.label)}
        <button
          type="button"
          class="clear-filters"
          onclick={() => reset(cause)}
        >
          {cause.reset}
        </button>
      {/each}
    </div>
  {/if}
</div>
<span class="sr-only" role="status" aria-live="polite">
  {empty ? view.text : ""}
</span>

<style>
  p {
    margin: 0;
  }
  .no-results-resets {
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    gap: 8px;
    margin-top: 12px;
  }
  /* A touch target, as the Filters button is. */
  .no-results-resets :global(.clear-filters) {
    min-height: 44px;
    overflow-wrap: anywhere;
  }
</style>
