<script lang="ts">
  import DialogHeader from "#lib/ui/DialogHeader.svelte";
  import ClearFiltersButton from "./ClearFiltersButton.svelte";
  // The phone's Filters sheet (#828): a modal <dialog> pinned to the bottom
  // edge. createFilterSheet moves the page's #filter-controls into the body
  // while it is open and back when it closes, and writes the counts into the
  // foot, finding every element here by its id. One copy of the markup, so
  // the list pages and Main branches never draw it twice.
</script>

<dialog
  id="filter-sheet"
  class="filter-sheet"
  aria-labelledby="filter-sheet-title"
>
  <DialogHeader
    class="filter-sheet-head"
    title="Filters"
    titleId="filter-sheet-title"
    closeLabel="Close filters"
    closeId="filter-sheet-close"
    closeClass="filter-sheet-close"
  />
  <div class="filter-sheet-body" id="filter-sheet-body"></div>
  <div class="filter-sheet-foot">
    <ClearFiltersButton class="filter-sheet-clear" id="filter-sheet-clear" />
    <button type="button" class="filter-sheet-show" id="filter-sheet-show">
      Show results
    </button>
    <span
      class="sr-only"
      id="filter-sheet-count"
      role="status"
      aria-live="polite"
    ></span>
  </div>
</dialog>
