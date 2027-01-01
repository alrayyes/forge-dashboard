<script lang="ts">
  import FilterGroup from "#lib/ui/FilterGroup.svelte";
  import FilterPill from "#lib/FilterPill.svelte";

  // The Auto-merge choice on the pull requests page: Any, On or Off, drawn as
  // the same labelled pill group as Forge, CI, Merge and Review (#5870). It is
  // drawn in the filter bar and again in the phone Filters sheet, so the two
  // cannot drift apart. The page finds the buttons by data-am and sets
  // aria-checked.
  let {
    sheet = false,
  }: {
    // The copy for the phone sheet, shown there only.
    sheet?: boolean;
  } = $props();
</script>

<FilterGroup
  class={sheet ? "am-group sheet-only" : "am-group"}
  label="Auto-merge"
  id="am-{sheet ? 'sheet' : 'bar'}"
>
  <FilterPill data-am="any" pressed={true}>Any</FilterPill>
  <!-- The page writes the numbers in. -->
  <FilterPill count={0} data-am="on" pressed={false} title="Auto-merge on">
    On
  </FilterPill>
  <FilterPill count={0} data-am="off" pressed={false} title="Auto-merge off">
    Off
  </FilterPill>
</FilterGroup>
