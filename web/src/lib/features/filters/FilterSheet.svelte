<script lang="ts">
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
  <div class="filter-sheet-head">
    <h2 id="filter-sheet-title">Filters</h2>
    <button
      type="button"
      class="filter-sheet-close dialog-close"
      id="filter-sheet-close"
      aria-label="Close filters"
    >
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="2"
        stroke-linecap="round"
        stroke-linejoin="round"
        aria-hidden="true"
        focusable="false"
      >
        <path d="M18 6 6 18" /><path d="M6 6l12 12" />
      </svg>
    </button>
  </div>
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
