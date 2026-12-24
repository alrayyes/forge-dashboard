<!--
@component
How far an issue's sub-issues are, as "3 of 7 done" with a short bar. The
words carry it; the bar only draws them, so readers skip it.
-->
<script lang="ts">
  import AttrChip from "#lib/ui/AttrChip.svelte";

  let {
    done,
    total,
    id,
    onpress,
  }: {
    done: number;
    total: number;
    id?: string;
    /** Opens the issue's dialog at its sub-issues. Absent: plain text. */
    onpress?: () => void;
  } = $props();
</script>

{#snippet bar()}<span class="bar" aria-hidden="true">
    <span style:width="{(done / total) * 100}%"></span>
  </span>{/snippet}

<AttrChip
  name="sub-issues"
  label="{done} of {total} done"
  glyph={bar}
  {id}
  {onpress}
/>

<style>
  .bar {
    width: 30px;
    height: 4px;
    flex: none;
    border-radius: 2px;
    overflow: hidden;
    background: var(--border);
  }
  .bar > span {
    display: block;
    height: 100%;
    background: currentColor;
  }
</style>
