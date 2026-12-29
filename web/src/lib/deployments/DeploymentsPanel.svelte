<!--
@component
The Deployments tab as the Branches page loads it, when first shown. It reads
the filters from the page's saved values and hands them back the same way, so
none of the tab's code is in the page's first load.
-->
<script lang="ts">
  import type { ComponentProps } from "svelte";
  import DeploymentsTab from "./DeploymentsTab.svelte";
  import {
    type DeploymentFilter,
    deploymentFilterFrom,
    deploymentFilterTo,
  } from "./deployments.js";

  let {
    saved,
    onfilter,
    ...tab
  }: Omit<ComponentProps<typeof DeploymentsTab>, "saved" | "onfilter"> & {
    saved: Record<string, string>;
    onfilter: (next: Record<string, string>, changed: string[]) => void;
  } = $props();

  const filter = $derived(deploymentFilterFrom(saved));

  function change(next: DeploymentFilter) {
    const before = deploymentFilterTo(filter);
    const after = deploymentFilterTo(next);
    onfilter(
      after,
      Object.keys(after).filter((key) => after[key] !== before[key]),
    );
  }
</script>

<DeploymentsTab {...tab} saved={filter} onfilter={change} />
