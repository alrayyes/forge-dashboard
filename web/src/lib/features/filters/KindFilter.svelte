<script lang="ts">
  // One row of pills that narrows a list by kind, with the phone's Filters
  // sheet and the way back. The list owns what is picked and passes this in
  // from the page, since a feature imports no other feature (#8875).
  import FilterGroup from "#lib/ui/FilterGroup.svelte";
  import FilterPill from "#lib/FilterPill.svelte";
  import ClearFiltersButton from "#lib/ui/ClearFiltersButton.svelte";
  import { createFilterSheet } from "#lib/ui/filter-sheet.js";
  import FilterSheet from "#lib/ui/FilterSheet.svelte";

  let {
    label,
    name,
    groupId,
    options,
    picked,
    results,
    onpick,
  }: {
    // Names the search landmark.
    label: string;
    name: string;
    groupId: string;
    options: { value: string; label: string; n: number }[];
    // "" is All.
    picked: string;
    results: number;
    onpick: (value: string) => void;
  } = $props();

  let sheet: ReturnType<typeof createFilterSheet> | undefined = $state();
  $effect(() => {
    const made = createFilterSheet();
    sheet = made;
    return () => {
      made.destroy();
      sheet = undefined;
    };
  });
  $effect(() => {
    sheet?.render({
      filters: picked === "" ? 0 : 1,
      results,
      unfiltered: picked === "",
    });
  });
</script>

<div class="filter-bar" role="search" aria-label={label}>
  <div class="filter-controls" id="filter-controls">
    <FilterGroup label={name} id={groupId}>
      <FilterPill pressed={picked === ""} onclick={() => onpick("")}>
        All
      </FilterPill>
      {#each options as option (option.value)}
        <FilterPill
          pressed={picked === option.value}
          count={option.n}
          onclick={() => onpick(option.value)}
        >
          {option.label}
        </FilterPill>
      {/each}
    </FilterGroup>
  </div>
  <div class="result-bar" id="result-bar">
    <button
      type="button"
      class="filters-trigger"
      id="filters-button"
      aria-haspopup="dialog"
      aria-controls="filter-sheet"
      aria-expanded="false"
    >
      Filters
    </button>
    <ClearFiltersButton
      id="clear-filters-button"
      disabled={picked === ""}
      onclick={() => onpick("")}
    />
  </div>
</div>
<FilterSheet />
