<script lang="ts">
  import {
    type MainBranchCounts,
    statusCount,
    type StatusPill,
  } from "#lib/main-branches.js";
  import FilterGroup from "#lib/ui/FilterGroup.svelte";
  import FilterPill from "#lib/FilterPill.svelte";

  // The status group of the Main branches filter (#1224): one pill per status,
  // in this order, with its count. One no row has is dimmed (#8494). All has no
  // count (#8337): the list says the total.
  const STATUS_PILLS: { key: StatusPill; label: string }[] = [
    { key: "all", label: "All" },
    { key: "failed", label: "Failing" },
    { key: "passed", label: "Passing" },
    { key: "running", label: "Running" },
    { key: "queued", label: "Queued" },
    { key: "cancelled", label: "Cancelled" },
    { key: "awaiting_approval", label: "Waiting for approval" },
    { key: "unknown", label: "Unknown" },
    { key: "none", label: "No pipeline" },
  ];

  let {
    offered,
    counts,
    status,
    shared,
    onselect,
  }: {
    offered: ReadonlySet<StatusPill>;
    counts: MainBranchCounts;
    status: StatusPill;
    // The status every row has, drawn in place of All while none is picked.
    shared?: StatusPill;
    onselect: (key: StatusPill) => void;
  } = $props();
</script>

<FilterGroup label="Status" id="mb-status">
  {#each STATUS_PILLS as { key, label } (key)}
    <FilterPill
      status={key === "all" ? undefined : key}
      hidden={key === "all" && shared !== undefined}
      pressed={key === (shared ?? status)}
      noMatch={!offered.has(key)}
      count={key === "all" ? undefined : statusCount(counts, key)}
      onclick={() => {
        if (key !== shared) onselect(key);
      }}
    >
      {label}
    </FilterPill>
  {/each}
</FilterGroup>
