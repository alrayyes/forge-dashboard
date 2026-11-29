<script lang="ts">
  import type { Snippet } from "svelte";

  // What can be done with a connection that is there. On a phone each
  // button takes half the row, whether or not it has a neighbour, or the
  // whole of it when stacked.
  let { stacked = false, children }: { stacked?: boolean; children: Snippet } =
    $props();
</script>

<div class={["actions", { stacked }]}>
  {@render children()}
</div>

<style>
  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    margin-top: 12px;
  }
  @media (width <= 760px) {
    .actions {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
    .stacked {
      grid-template-columns: minmax(0, 1fr);
    }
  }
</style>
