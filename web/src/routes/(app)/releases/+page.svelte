<script lang="ts">
  import Dashboard from "#lib/Dashboard.svelte";
  import { dashboardRead } from "#lib/dashboard-read.svelte.js";
  import { releasePackages } from "#lib/release-packages.svelte.js";

  // A row keeps the packages webhooks reported for its version (#8182). They
  // are asked for again with each answer of the layout's dashboard read.
  $effect(() => {
    void dashboardRead.data;
    releasePackages.read();
  });
</script>

<Dashboard view="releases" />
