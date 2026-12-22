<script lang="ts">
  import FilterGroup from "#lib/FilterGroup.svelte";
  import FilterPill from "#lib/FilterPill.svelte";
  import { refsChoiceLabel, refsChoiceShort } from "#lib/filters.js";

  // The Refs choice: Any, Has or No, drawn as the same labelled pill group as
  // the other choices (#5870). On the pull requests page it asks about an
  // issue, on Issues about a pull request. It is drawn in the filter bar and
  // again in the phone Filters sheet, so the two cannot drift apart. The page
  // finds the buttons by data-ref and sets aria-pressed.
  let {
    pulls,
    sheet = false,
  }: {
    pulls: boolean;
    // The copy for the phone sheet, shown there only.
    sheet?: boolean;
  } = $props();
</script>

<FilterGroup
  class={sheet ? "refs-group sheet-only" : "refs-group"}
  label={pulls ? "Refs issue" : "Refs PR"}
  id="refs-{sheet ? 'sheet' : 'bar'}"
>
  <FilterPill data-ref="any" pressed={true}>Any</FilterPill>
  {#each ["yes", "no"] as const as choice (choice)}
    <FilterPill
      data-ref={choice}
      pressed={false}
      title={refsChoiceLabel(pulls, choice)}
      aria-label="{refsChoiceShort(pulls, choice)}, {refsChoiceLabel(
        pulls,
        choice,
      ).toLowerCase()}"
    >
      {refsChoiceShort(pulls, choice)}
    </FilterPill>
  {/each}
</FilterGroup>
