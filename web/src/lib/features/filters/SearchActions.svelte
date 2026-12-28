<script lang="ts">
  // The two buttons that end a list's search row (#5896): Filters, then Clear
  // filters. filter-sheet.ts wires the first and words both of its states; the
  // caller passes what the second one takes.
  import type { HTMLButtonAttributes } from "svelte/elements";
  import ClearFiltersButton from "./ClearFiltersButton.svelte";

  let { clear = {} }: { clear?: HTMLButtonAttributes } = $props();
</script>

<div class="search-actions">
  <button
    type="button"
    class="filters-trigger"
    id="filters-button"
    aria-expanded="false"
    aria-controls="filter-controls"
  >
    Filters
  </button>
  <ClearFiltersButton id="clear-filters-button" {...clear} />
</div>
