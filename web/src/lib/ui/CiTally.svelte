<!--
@component
How many checks are in each state, beside a row's CI pill (#6158): a glyph
and a number each, under the pill on a wide screen and next to it on a phone.
The glyphs and numbers are hidden from a screen reader, which hears the one
label. ciPillModel() decides what is counted.
-->
<script lang="ts">
  import CheckGlyphs from "./CheckGlyphs.svelte";
  import type { CiTally } from "./ci-pill-model.js";

  let { tally }: { tally: CiTally | undefined } = $props();
</script>

{#if tally}<span class="ci-tally">
    <span class="ci-tally-marks" aria-hidden="true">
      {#each tally.rows as row (row.kind)}<span
          class="ci-tally-item"
          data-kind={row.kind}
        >
          <CheckGlyphs state={row.glyph} />{row.n}
        </span>{/each}
    </span><span class="sr-only">{tally.label}</span>
  </span>{/if}

<style>
  :global(.ci-slot) {
    flex-wrap: wrap;
    align-content: flex-start;
  }
  :global(.ci-tally) {
    flex: 0 0 100%;
    min-width: 0;
    font-size: 0.6875rem;
    font-weight: 500;
    line-height: 14px;
    font-variant-numeric: tabular-nums;
  }
  :global(.ci-tally-marks) {
    display: flex;
    flex-wrap: wrap;
    column-gap: 6px;
  }
  :global(.ci-tally-item) {
    display: inline-flex;
    align-items: center;
    gap: 2px;
    white-space: nowrap;
  }
  :global(.ci-tally .ci-tally-item .check-glyph) {
    width: 10px;
    height: 10px;
    flex: none;
  }
  /* Each state wears the pipeline dialog's colour for it (#6099). The glyph
     says it too, so colour is never the only cue. */
  :global(.ci-tally-item[data-kind="failed"]) {
    color: var(--critical);
  }
  :global(.ci-tally-item[data-kind="running"]) {
    color: var(--warning);
  }
  :global(.ci-tally-item[data-kind="waiting"]) {
    color: var(--queued);
  }
  :global(.ci-tally-item[data-kind="passed"]) {
    color: var(--good);
  }
  :global(.ci-tally-item[data-kind="skipped"]) {
    color: var(--ink-2);
  }
  /* Under the pill the counts take no room: they draw into the row's padding,
     so the pill stays on the row's line and the row is no taller for them.
     They hang 4px clear of it and centre on the slot, which is the pill (#7676). */
  @media (width > 760px) {
    :global(.ci-slot:has(> .ci-tally)) {
      position: relative;
    }
    :global(.ci-tally) {
      position: absolute;
      top: calc(100% + 4px);
      left: 50%;
      translate: -50%;
      width: max-content;
      line-height: 12px;
    }
  }
  @media (width <= 760px) {
    /* Beside the pill, which keeps its own width, within the height of its
       44px button. Narrow enough to leave the comment pill on the line at
       390px: two counts to a line. */
    :global(.ci-slot:has(> .ci-tally)) {
      width: calc(6.25rem + 4px + 2.5rem + 4px + 3.25rem);
      column-gap: 4px;
      align-content: center;
      align-items: center;
    }
    :global(.ci-slot:has(> .ci-tally) .ci-pill) {
      width: calc(6.25rem + 4px + 2.5rem);
      max-width: 100%;
    }
    :global(.ci-tally) {
      flex: 1 1 0;
    }
    :global(.ci-tally-marks) {
      column-gap: 2px;
    }
    :global(.ci-tally-item) {
      gap: 1px;
    }
  }
</style>
