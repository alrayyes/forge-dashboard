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
  /* Under the pill the counts draw into the row's bottom padding, so the row
     is no taller for them. A line under the cell's first one would be drawn
     over, so there they take their own room. */
  @media (width > 760px) {
    :global(.ci-tally) {
      line-height: 12px;
      margin-bottom: -12px;
    }
    :global(
      .status-cell:has(
          > .status-area,
          > .wait-slot:not(:empty),
          > .row-lock-cue,
          > .row-action-bar > :is(button, .split-button, .row-action-note)
        )
        .ci-tally
    ) {
      margin-bottom: 0;
    }
  }
  @media (width <= 760px) {
    /* Beside the pill, which keeps its own width, within the height of its
       44px button. */
    :global(.ci-slot:has(> .ci-tally)) {
      width: calc(6.25rem + 4px + 2.5rem + 4px + 3.75rem);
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
  }
</style>
