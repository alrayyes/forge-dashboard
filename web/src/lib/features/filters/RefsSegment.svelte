<script lang="ts">
  import FilterGroup from "#lib/FilterGroup.svelte";
  import FilterPill from "#lib/FilterPill.svelte";
  import { refsChoiceLabel, refsChoiceShort } from "#lib/filters.js";

  // The Refs choice, drawn as the same labelled pill group as the other
  // choices (#5870). On the pull requests page it asks about an issue: Any,
  // Has, Closes, Refs only or No, each with its count (#8459). On Issues it
  // asks about a pull request: Any, Has or No. It is drawn in the filter bar and
  // again in the phone Filters sheet, so the two cannot drift apart. The page
  // finds the buttons by data-ref and sets aria-checked.
  let {
    pulls,
    sheet = false,
  }: {
    pulls: boolean;
    // The copy for the phone sheet, shown there only.
    sheet?: boolean;
  } = $props();

  const choices = $derived(
    pulls
      ? (["yes", "closes", "refs", "no"] as const)
      : (["yes", "no"] as const),
  );
  // The page writes the number in; only pull requests show one.
  const count = $derived(pulls ? 0 : undefined);
</script>

<FilterGroup
  class={sheet ? "refs-group sheet-only" : "refs-group"}
  label={pulls ? "Refs issue" : "Refs PR"}
  id="refs-{sheet ? 'sheet' : 'bar'}"
>
  <FilterPill data-ref="any" pressed={true} {count}>Any</FilterPill>
  {#each choices as choice (choice)}
    <FilterPill
      {count}
      data-ref={choice}
      pressed={false}
      title={refsChoiceLabel(pulls, choice)}
      aria-label={pulls
        ? undefined
        : `${refsChoiceShort(pulls, choice)}, ${refsChoiceLabel(pulls, choice).toLowerCase()}`}
    >
      {refsChoiceShort(pulls, choice)}
    </FilterPill>
  {/each}
</FilterGroup>
