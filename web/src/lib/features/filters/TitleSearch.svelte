<script lang="ts">
  // The title search in the filter bar: the box, its slash hint and its clear
  // button, with the list of titles it offers. The page finds them by id, fills
  // the list and wires the clear button and the slash key itself.
  import { MAX_TITLE } from "./persistence.js";
</script>

<span class="search-wrap">
  <input
    id="title-filter"
    class="col-filter"
    data-col="title"
    type="text"
    maxlength={MAX_TITLE}
    placeholder="Title or #number"
    aria-label="Filter by title"
    aria-keyshortcuts="/"
    list="shared-title-options"
    autocomplete="off"
  />
  <kbd class="search-hint" aria-hidden="true">/</kbd>
  <button
    type="button"
    class="search-clear"
    id="title-filter-clear"
    aria-label="Clear title filter"
    aria-controls="title-filter"
  >
    <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
      <path
        d="M4 4l8 8M12 4l-8 8"
        fill="none"
        stroke="currentColor"
        stroke-width="1.75"
        stroke-linecap="round"
      />
    </svg>
  </button>
</span>
<datalist id="shared-title-options"></datalist>
