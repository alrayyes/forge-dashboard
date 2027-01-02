<script lang="ts">
  import FilterGroup from "#lib/ui/FilterGroup.svelte";
  import FilterPill from "#lib/FilterPill.svelte";

  // The From choice on Pull requests and Issues: Anyone or Outside contributors,
  // drawn as the same labelled pill group as the other choices (#5870). It is
  // drawn in the filter bar and again in the phone Filters sheet, so the two
  // cannot drift apart. The page finds the buttons by data-from and sets
  // aria-checked.
  let {
    sheet = false,
  }: {
    // The copy for the phone sheet, shown there only.
    sheet?: boolean;
  } = $props();
</script>

<FilterGroup
  class={sheet ? "from-group sheet-only" : "from-group"}
  label="From"
  id="from-{sheet ? 'sheet' : 'bar'}"
>
  <FilterPill data-from="any" pressed={true}>Anyone</FilterPill>
  <!-- The page writes the number in. -->
  <FilterPill
    count={0}
    data-from="outside"
    pressed={false}
    title="From outside contributors"
  >
    Outside contributors
  </FilterPill>
</FilterGroup>
