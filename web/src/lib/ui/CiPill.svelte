<!--
@component
The CI pill every board draws: a button that opens the pipeline when it has
`onopen`, a plain badge when it has not. ciPillModel() decides what it says.
One capsule: a glyph, a word and, while a run is going, its count ("Running
6/36"), over a fill that grows as checks finish. It is as wide as the cell
reserves for it while it has a count and as wide as a bare word needs when it
has none. A new model changes the text and the fill in place and keeps every
node, so focus, hover and a click that a redraw lands in the middle of stay
where they are and the fill can move.

The name is the pill's own content: the visible word and a hidden line such as
"12 of 44 checks done" (WCAG 2.5.3 label in name). "Open pipeline" is its
description. The fill and the second copy of the word, which is the ink on the
fill, are hidden from a screen reader; nothing is announced on a poll.
It has no popover: the counts per state are drawn beside it by CiTally.svelte.
While the forge can't be asked, `earlier` marks it as an earlier answer, in the
name after its words, with no tooltip: a hover-only line is out of reach for a
keyboard and a touch screen (WCAG 1.4.13). A badge nothing announces keeps it as
its tooltip.
-->
<script lang="ts">
  import { untrack } from "svelte";
  import { CHECK_GLYPHS } from "../check-glyphs.js";
  import CheckGlyphs from "./CheckGlyphs.svelte";
  import type { CiPillDraw } from "./ci-pill-model.js";
  import { listenCiPill } from "./ci-pill-listen.js";

  let {
    model,
    earlier,
    id,
    announce = true,
    onopen,
    wire,
  }: CiPillDraw & {
    // Only a button takes it.
    id?: string;
    // False leaves the words to a name the caller sets (the issue pill).
    announce?: boolean;
    onopen?: (button: HTMLElement) => void;
    // Adds the caller's own listeners, once, when the pill is first drawn.
    wire?: (pill: HTMLElement) => void;
  } = $props();

  const uid = $props.id();
  // A pill that announces itself says the earlier answer in its name, so it
  // has no tooltip (WCAG 1.4.13). A badge nothing announces keeps it as its
  // only words; the link around it carries its own name.
  let tip = $derived(announce ? undefined : earlier || undefined);
  let fill = $derived(
    model.fill === undefined
      ? undefined
      : `${Math.round(model.fill * 1000) / 10}%`,
  );

  // The click reads `onopen` when it happens, so a redraw's own takes over.
  const listen = (element: HTMLElement) =>
    untrack(() => {
      listenCiPill(
        element,
        onopen ? (button) => onopen?.(button) : undefined,
        wire,
      );
    });
</script>

{#snippet label(
  over = false,
)}{#if CHECK_GLYPHS[model.glyph]?.length}<CheckGlyphs
      state={model.glyph}
    />{:else}<span class="dot"></span>{/if}{#if over}<span
      class="ci-word"
      data-word={model.word}
    ></span>{:else}<span class="ci-word">
      {model.word}
    </span>{/if}{#if model.live}<span class="ci-live">
      <CheckGlyphs state="running" />
    </span>{/if}{#if over}<span class="ci-count" data-count={model.count}
    ></span>{:else}<span
      class="ci-count"
      aria-hidden="true"
      data-count={model.count}
    >
      {#if announce}{model.count}{/if}
    </span>{/if}{/snippet}

<!-- No whitespace between the nodes: the pill's text is read from them. The
     fill and the second copy of the word are drawn for the eye only. -->
{#snippet inside()}{#if model.rechecking}<span
      class="ci-recheck"
      aria-hidden="true"
    >
      &#8635;
    </span>{/if}<span class="ci-track">
    <span class="ci-fill" aria-hidden="true"></span><span class="ci-label">
      {@render label()}
    </span><span class="ci-label ci-label-over" aria-hidden="true">
      {@render label(true)}
    </span>
  </span>{#if announce && model.hidden}{" "}<span class="sr-only">
      {model.hidden}
    </span>{/if}{#if announce && earlier}<span class="sr-only">
      {` ${earlier}`}
    </span>{/if}{/snippet}

{#if onopen}<button
    type="button"
    class={model.classes}
    {id}
    style:--fill={fill}
    aria-describedby="{uid}-open"
    data-claim={earlier ? "carried_over" : undefined}
    title={tip}
    {@attach listen}
  >
    {@render inside()}<span id="{uid}-open" hidden> Open pipeline </span>
  </button>{:else}<span
    class={model.classes}
    style:--fill={fill}
    data-claim={earlier ? "carried_over" : undefined}
    title={tip}
    {@attach listen}
  >
    {@render inside()}
  </span>{/if}

<style>
  /* Plain :global(), with no :where() to scope by: the classes say exactly
     what these are, so the rules keep the specificity they had in
     /style.css. The glyph rules shared with the pipeline panel and the filter
     pills stay there, as do the one-line row's own rules for the pill.
     The cell reserves the full width in every state, so a count arriving in a
     poll moves nothing but the capsule's own edge. */
  :global(.ci-pill) {
    --ci-track: calc(6.25rem + 4px + 2.5rem);
    /* Above .title::after's stretched-link overlay, or the pill would be
       unreachable under it. */
    position: relative;
    z-index: 1;
    display: inline-flex;
    align-items: center;
    gap: 4px;
    font-size: 0.71875rem;
    font-weight: 500;
    padding: 0;
    background: none;
    color: inherit;
    white-space: nowrap;
    font-family: inherit;
    border: none;
    /* The pill opens the pipeline (#1139): WCAG 2.5.8's 24px minimum. */
    min-height: 24px;
  }
  :global(.ci-slot) {
    flex: none;
    /* Never wider than the cell it sits in: the reserved width follows the
       root font size, and a cell sized in px at 400% text cannot hold it. */
    width: calc(6.25rem + 4px + 2.5rem);
    max-width: 100%;
    display: flex;
    container-type: inline-size;
  }
  :global(.ci-slot .ci-pill) {
    box-sizing: border-box;
    width: 100%;
  }
  /* Only the button reads as one. A badge opens nothing (the no-checks pill,
     the details header, the Related band), so it keeps the default cursor. */
  :global(button.ci-pill) {
    cursor: pointer;
  }

  :global(a.ci-pill) {
    text-decoration: none;
  }

  /* A press lands on the button itself, never on a glyph or count inside it. A
     poll changes those in place, and a browser drops the click when the node
     that was pressed has gone. */
  :global(button.ci-pill > *) {
    pointer-events: none;
  }

  /* A pill that opens something underlines on hover rather than dimming
     (#7002, #8251): a filter would take the failed pill's text from 4.68:1 to
     about 4.53:1, and the underline leaves the colours, and so the contrast, as
     they are. A disabled button is not a pill that opens anything. */
  :global(a.ci-pill:hover),
  :global(button.ci-pill:not(:disabled):hover) {
    text-decoration: underline;
  }

  :global(.ci-pill:focus-visible) {
    outline: 2px solid var(--accent);
    outline-offset: 1px;
  }

  /* The capsule. Both copies of the label sit in one grid cell, so they line
     up exactly and the track is as wide as the words when a board sets
     width: auto on it. */
  :global(.ci-track) {
    position: relative;
    box-sizing: border-box;
    flex: none;
    display: grid;
    align-items: center;
    justify-items: center;
    width: var(--ci-track);
    /* 24px, growing with the root font only as fast as a title line does, so
       the pill and the title share a centre at 200% text. */
    height: max(24px, 1.1rem);
    overflow: hidden;
    border: 1px solid transparent;
    border-radius: 999px;
    background: var(--ci-bg, var(--neutral-bg));
    color: var(--ci-ink, var(--ink-2));
  }
  /* The second copy's word is drawn by the style, so it is no text to copy,
     search or read: the pill's text is the word once. */
  :global(.ci-label-over .ci-word::after) {
    content: attr(data-word);
  }
  /* Each copy spans the track, as the fill does: the ink on the fill is
     clipped by a percentage of its own box, so a word-wide box would change
     ink away from the fill's edge (#6131). */
  :global(.ci-label) {
    grid-area: 1 / 1;
    justify-self: stretch;
    display: inline-flex;
    justify-content: center;
    align-items: center;
    gap: 6px;
    padding: 0 8px;
  }
  /* The ink on the fill: the same label over the filled part only. */
  :global(.ci-label-over) {
    color: var(--ci-ink-on-fill);
    clip-path: inset(0 calc(100% - var(--fill, 0%)) 0 0);
  }
  :global(.ci-fill) {
    position: absolute;
    inset: 0 auto 0 0;
    width: var(--fill, 0%);
    background: var(--ci-fill, transparent);
  }
  :global(.ci-pill:not(.filled) .ci-fill),
  :global(.ci-pill:not(.filled) .ci-label-over) {
    display: none;
  }
  :global(.ci-pill.filled .ci-track) {
    background: var(--surface-sunken);
    border-color: var(--ci-fill);
  }
  /* The fill moves only for someone who has not asked for less motion. */
  @media (prefers-reduced-motion: no-preference) {
    :global(.ci-fill) {
      transition: width 0.4s ease;
    }
    :global(.ci-label-over) {
      transition: clip-path 0.4s ease;
    }
  }

  /* The quiet "rechecking" cue (#5772): a dashed track and a small refresh mark
     on the track's top corner, outside the box so it moves nothing and cannot
     meet the word. The name says it in words; this is for the eye. */
  :global(.ci-pill.rechecking .ci-track) {
    border-style: dashed;
  }
  :global(.ci-recheck) {
    position: absolute;
    /* Three pixels above the track's top edge, whatever the button's height:
       the track is centred in a button that is 44px tall on a phone. */
    top: calc(50% - max(24px, 1.1rem) / 2 - 3px);
    left: calc(var(--ci-track) - 12px);
    z-index: 1;
    display: grid;
    place-items: center;
    width: 12px;
    height: 12px;
    border-radius: 50%;
    font-size: 0.5625rem;
    line-height: 1;
    background: var(--surface);
    color: var(--ink-2);
    pointer-events: none;
  }
  @media (forced-colors: active) {
    :global(.ci-recheck) {
      background: Canvas;
      color: CanvasText;
    }
  }

  /* The one count, inside the capsule after the word, in the word's colours
     (and on the fill, the second copy's). It is empty when no run is going. */
  :global(.ci-count) {
    font-size: 0.6875rem;
    font-weight: 500;
    font-variant-numeric: tabular-nums;
  }
  /* Nothing to count: the capsule is as wide as it was before the count moved
     in, as wide as a word and its glyph need, left in the full-width cell. */
  :global(.ci-pill:has(.ci-count[data-count=""])) {
    --ci-track: 6.25rem;
  }
  :global(.ci-count[data-count=""]) {
    display: none;
  }
  /* The second copy draws it from the attribute, as it does the word. */
  :global(.ci-label-over .ci-count::after) {
    content: attr(data-count);
  }

  /* The cell was narrower than the full slot (a large root font size): the
     capsule takes the whole width and the count gives its room to the glyph
     and the word, which would clip beside it. The name carries the count. */
  @container (width < calc(6.25rem + 4px + 2.5rem)) {
    :global(.ci-pill),
    :global(.ci-pill:has(.ci-count[data-count=""])) {
      --ci-track: 100%;
    }
    :global(.ci-count) {
      display: none;
    }
  }

  /* Only the "No checks" badge still draws a dot; every other CI state has a
     glyph (#1563). */
  :global(.ci-pill .dot) {
    width: 7px;
    height: 7px;
    border-radius: 50%;
    flex: none;
    background: currentColor;
  }

  /* The state's colours: the ink on an empty track, the fill, and the plain
     pair a pill draws without a fill. web/src/lib/ci-pill-contrast.test.ts
     holds each to 4.5:1, which axe can't (it files these as incomplete). */
  :global(.ci-pill.success) {
    --ci-bg: var(--good-bg);
    --ci-ink: var(--good);
    --ci-fill: var(--good);
  }
  /* Failed is the strongest weight: bold, and ringed inside its own box so the
     ring never changes the size. Passed stays calm. */
  :global(.ci-pill.failure) {
    --ci-bg: var(--critical-bg);
    --ci-ink: var(--critical);
    --ci-fill: var(--critical);
    font-weight: 700;
  }
  :global(.ci-pill.failure .ci-track) {
    border-color: var(--critical);
  }
  :global(.ci-pill.pending) {
    --ci-bg: var(--warning-bg);
    --ci-ink: var(--warning);
    --ci-fill: var(--warning);
  }
  /* Queued is blue, never the neutral grey: --neutral is 3.52:1 on white. */
  :global(.ci-pill.pending.queued) {
    --ci-bg: var(--queued-bg);
    --ci-ink: var(--queued);
    --ci-fill: var(--queued);
  }
  /* Cancelled (#1950): nothing broke, so the neutral pair, never critical. The
     word and the stop glyph carry it, not the colour. Unknown (#4063) is
     neither a pass nor a failure either. */
  :global(.ci-pill.cancelled),
  :global(.ci-pill.unknown),
  :global(.ci-pill.success.all-skipped) {
    --ci-bg: var(--neutral-bg);
    --ci-ink: var(--ink-2);
  }
  :global(.ci-pill.none) {
    --ci-bg: var(--neutral-bg);
    --ci-ink: var(--ink-3);
  }
  /* Waiting for workflow approval (#1280): held, not broken, so the warning
     pair rather than critical. The short word and the glyph carry it. */
  :global(.ci-pill.awaiting) {
    --ci-bg: var(--warning-bg);
    --ci-ink: var(--warning);
  }
  /* A failed pill whose pipeline is still going keeps its running marker, so a
     red row is not read as the final answer (#2968). */
  :global(.ci-live) {
    display: inline-flex;
    align-items: center;
  }
  :global(.ci-pill .check-glyph) {
    width: 12px;
    height: 12px;
  }

  @media (forced-colors: active) {
    :global(.ci-track) {
      border-color: CanvasText;
    }
    :global(.ci-fill) {
      background: Highlight;
    }
    /* No backplate: the plate forced colours puts behind text would hide
       this word on the fill. */
    :global(.ci-label-over) {
      forced-color-adjust: none;
      color: HighlightText;
    }
  }

  /* A pill that carries its pull request's pipeline: the number, then the state
     as the pill's right segment, behind a divider and flush with its edge, never
     a capsule of its own (#6400). It is as wide as its words, and a run that is
     going adds its count and fill, as the pull request's own row has them. */
  :global(.linked-pr.with-ci) {
    display: inline-flex;
    align-items: center;
    gap: 4px;
  }
  :global(.linked-pr .ci-pill) {
    align-self: stretch;
    align-items: stretch;
    /* Over the outer pill's padding, and to its right end on a second line. */
    margin: calc(-1 * var(--pill-pad-block, 1px))
      calc(-1 * var(--pill-pad-inline, 7px))
      calc(-1 * var(--pill-pad-block, 1px)) auto;
    min-height: 0;
    font-size: 0.65625rem;
    line-height: 1.4;
  }
  /* Three classes, to outrank the state colours' own track rules. */
  :global(.linked-pr .ci-pill .ci-track) {
    width: auto;
    height: auto;
    border-width: 0 0 0 1px;
    border-color: var(--border);
    border-radius: 0;
    background: transparent;
  }
  :global(.linked-pr .ci-label) {
    padding: 2px 7px 2px 5px;
  }
  :global(.linked-pr .ci-recheck) {
    display: none;
  }
  /* The run's progress, as on the pull request's own row: the fill grows
     behind the word and the count follows it, inside the pill. */
  /* A settled pill is its word alone: no fill, as before. Only a run that is
     going draws one. */
  :global(.linked-pr .ci-pill:has(.ci-count[data-count=""]) .ci-fill),
  :global(.linked-pr .ci-pill:has(.ci-count[data-count=""]) .ci-label-over) {
    display: none;
  }
  /* A link names itself from its text, and the count is no word of that name,
     so the style draws it from the attribute, as with the word on the fill. */
  :global(.linked-pr .ci-label:not(.ci-label-over) .ci-count::after) {
    content: attr(data-count);
  }
  /* A held run on an issue row has a long name: it wraps rather than widen the pill past a phone. */
  :global(.linked-pr.with-ci:has(.ci-pill.awaiting)) {
    white-space: normal;
    text-align: left;
    border-radius: 12px;
    max-width: 100%;
  }
  @media (width <= 760px) {
    /* A tap target on a phone (#1139): the button is 44px, the capsule inside
       keeps its height. */
    :global(button.ci-pill) {
      min-height: 44px;
    }
  }
</style>
