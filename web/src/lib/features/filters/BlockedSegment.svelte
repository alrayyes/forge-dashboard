<script lang="ts">
  import FilterGroup from "#lib/ui/FilterGroup.svelte";
  import FilterPill from "#lib/FilterPill.svelte";

  // The Blocked choice on the Issues page: Any, Can start or Blocked. It is
  // drawn as the same labelled pill group as the other choices (#5870), in the
  // filter bar and again in the phone Filters sheet, so the two cannot drift
  // apart. The page finds the buttons by data-blocked and sets aria-checked.
  let {
    sheet = false,
    issues = true,
  }: {
    // The copy for the phone sheet, shown there only.
    sheet?: boolean;
    // Only the Issues page has the choice; any other page draws nothing.
    issues?: boolean;
  } = $props();
</script>

{#if issues}
  <FilterGroup
    class={sheet ? "blocked-group sheet-only" : "blocked-group"}
    label="Blocked"
    id="blocked-{sheet ? 'sheet' : 'bar'}"
  >
    <FilterPill data-blocked="any" pressed={true}>Any</FilterPill>
    <!-- The page writes the numbers in. -->
    <FilterPill
      count={0}
      data-blocked="can-start"
      pressed={false}
      title="Can start, nothing open blocks it"
    >
      Can start
    </FilterPill>
    <FilterPill
      count={0}
      data-blocked="blocked"
      pressed={false}
      title="Blocked, something open blocks it"
    >
      Blocked
    </FilterPill>
  </FilterGroup>
{/if}
