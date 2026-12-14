<script lang="ts">
  import { dashboardRead } from "#lib/dashboard-read.svelte.js";
  import { appHeldAutoMergeCopy } from "#lib/forge-copy.js";
  import { forgesManagedBy } from "#lib/forges.js";
</script>

<!-- Capabilities arrive with the first read, after first paint. -->
{#each (dashboardRead.data, forgesManagedBy("app")) as forge (forge)}
  {@const copy = appHeldAutoMergeCopy(forge)}
  <div class="card" id="{forge}-auto-merge">
    <h2>{copy.heading}</h2>
    <p class="field-hint">{copy.intro}</p>
    <ul class="field-hint">
      {#each copy.items as item (item)}
        <li>{item}</li>
      {/each}
    </ul>
  </div>
{/each}
