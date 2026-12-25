<script lang="ts">
  // The Created and Updated filters in the filter bar and the phone Filters
  // sheet. The page finds them by id and hides one while it has no range to list,
  // unless one is set so it can be undone (#8494).
  //
  // Main branches draws its one Committed filter with it (#6163), and drives
  // it: `value` is the pick, `offered` the ranges to show.
  import { tick } from "svelte";
  import { AGE_RANGES } from "./offers.js";

  let {
    filters = [
      ["created", "Created"],
      ["updated", "Updated"],
    ],
    value,
    offered,
    onchange,
  }: {
    filters?: string[][];
    value?: string;
    offered?: ReadonlySet<string>;
    onchange?: (value: string) => void;
  } = $props();

  // Spread, so a page that sets neither keeps a select it drives itself.
  const driven = $derived(
    onchange
      ? {
          value,
          // No range any row is in, and none picked: nothing to choose.
          hidden: offered?.size === 0,
          onchange: async (e: Event) => {
            const select = e.currentTarget as HTMLSelectElement;
            onchange(select.value);
            // A pick that leaves `value` as it was redraws nothing: the
            // label picked under a shared range has to give way again (#8585).
            await tick();
            select.value = value ?? "";
          },
        }
      : {},
  );
</script>

{#each filters as [name, label] (name)}
  <select
    class="col-filter"
    id="{name}-filter"
    data-col={name}
    aria-label="Filter by {name}"
    {...driven}
  >
    <option value="">{label}</option>
    {#each AGE_RANGES as range (range.value)}
      {#if !offered || offered.has(range.value)}
        <option value={range.value}>{range.label}</option>
      {/if}
    {/each}
  </select>
{/each}
