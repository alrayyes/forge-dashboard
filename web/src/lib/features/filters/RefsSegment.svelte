<script lang="ts">
  import FilterGroup from "#lib/ui/FilterGroup.svelte";
  import FilterPill from "#lib/FilterPill.svelte";
  import { refsChoiceLabel, refsChoiceShort } from "#lib/filters.js";

  // The Refs choice, drawn as the same labelled pill group as the other
  // choices (#5870): Any, Has, Closes, Refs only or No, each but Any with its count.
  // On the pull requests page it asks about an issue (#8459), on Issues about
  // a pull request (#8489). It is drawn in the filter bar and again in the
  // phone Filters sheet, so the two cannot drift apart. The page finds the
  // buttons by data-ref and sets aria-checked.
  let {
    pulls,
    sheet = false,
  }: {
    pulls: boolean;
    // The copy for the phone sheet, shown there only.
    sheet?: boolean;
  } = $props();

  const choices = ["yes", "closes", "refs", "no"] as const;
</script>

<FilterGroup
  class={sheet ? "refs-group sheet-only" : "refs-group"}
  label={pulls ? "Refs issue" : "Refs PR"}
  id="refs-{sheet ? 'sheet' : 'bar'}"
>
  <!-- The page writes the numbers in. -->
  <FilterPill data-ref="any" pressed={true}>Any</FilterPill>
  {#each choices as choice (choice)}
    <FilterPill
      count={0}
      data-ref={choice}
      pressed={false}
      title={refsChoiceLabel(pulls, choice)}
    >
      {refsChoiceShort(pulls, choice)}
    </FilterPill>
  {/each}
</FilterGroup>
