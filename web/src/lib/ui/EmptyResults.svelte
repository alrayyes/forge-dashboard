<script lang="ts">
  import { tick } from "svelte";
  import type { HTMLAttributes } from "svelte/elements";
  import type { EmptyCause, EmptyView } from "#lib/data/empty-view.js";

  // The message over a list the filters emptied (#6126): what is set, one
  // button per filter that undoes only that filter, and a status region that
  // says it once when the list empties. Nothing here picks for the reader or
  // moves focus until a button is pressed.
  let {
    empty,
    view,
    class: className = "",
    ...rest
  }: {
    empty: boolean;
    view: EmptyView;
    class?: string;
  } & Omit<HTMLAttributes<HTMLDivElement>, "hidden"> = $props();

  async function reset(cause: EmptyCause) {
    cause.clear();
    await tick();
    cause.focus?.()?.focus();
  }
</script>

<div {...rest} class="no-results {className}" hidden={!empty}>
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
    /* At 400% text one word is wider than a phone (#4638). */
    overflow-wrap: anywhere;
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
    /* The shared button is flex: none, which at 400% text keeps a long label
       wider than a phone; let it shrink and wrap instead. */
    flex: 0 1 auto;
    max-width: 100%;
    overflow-wrap: anywhere;
  }
</style>
