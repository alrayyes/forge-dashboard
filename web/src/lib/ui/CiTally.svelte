<!--
@component
How many checks are in each state, beside a row's CI pill (#6158): a glyph
and a number each, under the pill on a wide screen and next to it on a phone.
The glyphs and numbers are hidden from a screen reader, which hears the one
label. ciPillModel() decides what is counted.
With `onopen` a click on the counts opens the pipeline, as the pill does (#8351). The
pill stays the one control for the keyboard and a screen reader, so the counts
are no second tab stop and no button of their own, and they say the same words.
-->
<script lang="ts">
  import CheckGlyphs from "./CheckGlyphs.svelte";
  import type { CiTally } from "./ci-pill-model.js";

  let {
    tally,
    onopen,
  }: {
    tally: CiTally | undefined;
    onopen?: (button: HTMLElement) => void;
  } = $props();

  // Reads `onopen` when the click happens, so a redraw's own takes over.
  const listen = (el: HTMLElement) => {
    const click = () => onopen?.(el);
    el.addEventListener("click", click);
    return () => el.removeEventListener("click", click);
  };
</script>

{#snippet inside(t: CiTally)}<span class="ci-tally-marks" aria-hidden="true">
    {#each t.rows as row (row.kind)}<span
        class="ci-tally-item"
        data-kind={row.kind}
      >
        <CheckGlyphs state={row.glyph} />{row.n}
      </span>{/each}
  </span><span class="sr-only">{t.label}</span>{/snippet}

<!-- A pointer shortcut to the pill's dialog: the listener is attached, not
     declared, as the pill's is, and the span takes no focus. -->
{#if tally}<span class={["ci-tally", { opens: !!onopen }]} {@attach listen}>
    {@render inside(tally)}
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
  /* The counts open the pipeline (#8351): over the row's stretched link, like
     the pill. The pill is still the keyboard's control, so no focus ring. */
  /* Positioned already: absolute under the pill, a flex item beside it. */
  :global(.ci-tally.opens) {
    z-index: 1;
    cursor: pointer;
  }
  :global(.ci-tally.opens > *) {
    pointer-events: none;
  }
  :global(.ci-tally.opens:hover .ci-tally-marks) {
    text-decoration: underline;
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
    /* A tap target on a phone (#1139): as tall as the pill's button. */
    :global(.ci-tally.opens) {
      min-height: 44px;
      display: flex;
      align-items: center;
    }
    :global(.ci-tally-marks) {
      column-gap: 2px;
    }
    :global(.ci-tally-item) {
      gap: 1px;
    }
  }
</style>
