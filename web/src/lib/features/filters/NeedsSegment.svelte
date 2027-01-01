<script lang="ts">
  import FilterGroup from "#lib/ui/FilterGroup.svelte";
  import FilterPill from "#lib/FilterPill.svelte";

  // The Show choice on Pull requests, Bot pull requests and Issues: everything,
  // or only the rows marked "Needs you" (#8877). Drawn in the filter bar and
  // again in the phone Filters sheet. The page finds the buttons by data-needs
  // and writes the count and aria-checked.
  let {
    sheet = false,
  }: {
    // The copy for the phone sheet, shown there only.
    sheet?: boolean;
  } = $props();
</script>

<FilterGroup
  class={sheet ? "needs-group sheet-only" : "needs-group"}
  label="Show"
  id="needs-{sheet ? 'sheet' : 'bar'}"
>
  <FilterPill data-needs="any" pressed={true}>All</FilterPill>
  <FilterPill data-needs="you" pressed={false}>
    Needs you
    <span class="filter-pill-count"></span>
  </FilterPill>
</FilterGroup>
