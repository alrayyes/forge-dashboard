<script lang="ts">
  import Dashboard from "#lib/page/Dashboard.svelte";
  import { ReleasesBoard } from "#lib/features/releases/index.js";
  import { releasePackages } from "#lib/release-packages.svelte.js";

  // A row keeps the packages webhooks reported for its version (#8182), read
  // again as the dashboard stream says one was published (#8051).
  $effect(() => releasePackages.watch());
</script>

<Dashboard view="releases" releasesBoard={ReleasesBoard} />
