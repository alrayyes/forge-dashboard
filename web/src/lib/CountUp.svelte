<script lang="ts">
  // A number that counts to its value (#7423). The value itself is the only
  // text in the page, so it holds the width and is all a screen reader gets;
  // the steps are drawn over it.
  let { value, step }: { value: string | number; step?: string } = $props();

  const counting = $derived(step !== undefined && step !== String(value));
</script>

<span class="count-up" class:counting data-step={counting ? step : undefined}>
  <span>{value}</span>
</span>

<style>
  .count-up {
    display: inline-block;
    position: relative;
    font-variant-numeric: tabular-nums;
  }
  .counting > span {
    opacity: 0;
  }
  .counting::after {
    content: attr(data-step);
    /* Empty alternative text: the steps are never read out. */
    content: attr(data-step) / "";
    position: absolute;
    top: 0;
    left: 0;
    right: 0;
    /* Right-aligned in a column of counts, left under a heading. */
    text-align: inherit;
    white-space: nowrap;
  }
</style>
