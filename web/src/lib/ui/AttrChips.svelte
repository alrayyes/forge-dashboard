<!--
@component
The chips of an attribute cluster, in the order given. The cluster itself is
the caller's: a row moves it between its cells, and the details dialog adopts
it. Not keyed, since label names can repeat.
-->
<script lang="ts">
  import type { AttrChipModel } from "./attr-chip-model.js";
  import AttrChip from "./AttrChip.svelte";

  let { chips }: { chips: AttrChipModel[] } = $props();
</script>

<!-- No whitespace between the nodes. -->
{#each chips as chip}<AttrChip {...chip} />{/each}

<style>
  /* Plain :global(), as in AttrChip.svelte. Where a row's empty cluster is
     hidden stays in /style.css, with the rows' layouts. */
  :global(.attr-cluster) {
    /* Never narrower than its widest chip: when that doesn't fit beside the
       CI slot, the cluster drops under it (the state group wraps) instead of
       squeezing the chip (#3250). */
    flex: 1 1 auto;
    min-width: min-content;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px;
  }
</style>
