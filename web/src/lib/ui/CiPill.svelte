<!--
@component
The CI pill every board draws: a button that opens the pipeline when it has
`onopen`, a plain badge when it has not. ciPillModel() decides what it says.
One fixed-width capsule that never changes size: a glyph and a word, a fill
that grows as checks finish, and one count beside it while a run is going. A
new model changes the text and the fill in place and keeps every node, so
focus, hover and a click that a redraw lands in the middle of stay where they
are and the fill can move.

The name is the pill's own content: the visible word and a hidden line such as
"12 of 44 checks done" (WCAG 2.5.3 label in name). "Open pipeline" is its
description. The fill and the second copy of the word, which is the ink on the
fill, are hidden from a screen reader; nothing is announced on a poll.
A button pill also opens a popover under it on hover and keyboard focus (#6059):
the model's summary and a line per state, hidden from a screen reader since the
name already says them, drawn only while open and out of the flow. It is the
button's own child, so the pointer can move onto it.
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
  import { listenCiTip, tipPlacement } from "./ci-pill-tip.js";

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
  // Whether the popover is open (#6059): on hover, and on keyboard focus.
  let open = $state(false);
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
      // Only a button that announces itself: a badge opens nothing.
      if (onopen && announce) {
        return listenCiTip(element, (now) => (open = now));
      }
    });

  // Keeps the popover on the screen. It is measured as it opens, in the turn
  // it is drawn, and moved with a transform, so nothing in the row shifts.
  const place = (tip: HTMLElement) => {
    const button = tip.parentElement;
    if (!button) return;
    // A tab bar fixed along the bottom of a phone is not room for it.
    const bar = document.querySelector(".bottom-nav");
    const barBox = bar?.getBoundingClientRect();
    const barTop =
      bar &&
      barBox &&
      barBox.height > 0 &&
      getComputedStyle(bar).position === "fixed"
        ? barBox.top
        : window.innerHeight;
    const { shift, above } = tipPlacement(
      tip.getBoundingClientRect(),
      {
        width: document.documentElement.clientWidth,
        height: Math.min(window.innerHeight, barTop),
      },
      button.getBoundingClientRect().height,
    );
    tip.style.setProperty("--ci-tip-shift", `${shift}px`);
    if (above) tip.dataset.above = "";
  };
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
  </span><span class="ci-count" aria-hidden="true" data-count={model.count}>
    {#if announce}{model.count}{/if}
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
    data-tip-open={open && model.tip ? "" : undefined}
    title={tip}
    {@attach listen}
  >
    {@render inside()}<span id="{uid}-open" hidden>
      Open pipeline
    </span>{#if open && model.tip}<span
        class="ci-tip"
        aria-hidden="true"
        {@attach place}
      >
        <span class="ci-tip-box">
          <span class="ci-tip-summary">{model.tip.summary}</span>
          {#each model.tip.rows as row (row.kind)}<span
              class="ci-tip-row"
              data-kind={row.kind}
            >
              <CheckGlyphs state={row.glyph} />{row.text}
            </span>{/each}
        </span>
      </span>{/if}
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
     The pill is --ci-track wide and the count beside it --ci-count wide in
     every state, so nothing that changes in a poll moves anything. */
  :global(.ci-pill) {
    --ci-track: 6.25rem;
    --ci-count: 2.5rem;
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

  :global(button.ci-pill:hover .ci-track) {
    filter: brightness(0.95);
  }

  /* The popover (#6059): it hangs under the pill, drawn only while it is open,
     so it is no text of the pill's when it is shut, and out of the flow, so it
     moves nothing. It is the button's own child, so the pointer can cross onto
     it and the pill stays hovered (WCAG 1.4.13); the box starts right at the
     button's edge, its gap inside it, so there is no dead strip between them.
     Aria-hidden: the pill's name already says it. */
  :global(.ci-pill[data-tip-open]) {
    /* Over the next row's pill, which sits at 1 too. */
    z-index: 5;
  }
  :global(.ci-tip) {
    position: absolute;
    top: 100%;
    left: 0;
    z-index: 1;
    transform: translateX(var(--ci-tip-shift, 0px));
    width: max-content;
    max-width: min(18rem, calc(100vw - 16px));
    cursor: default;
    text-align: left;
    white-space: normal;
    font-weight: 500;
  }
  :global(.ci-tip[data-above]) {
    top: auto;
    bottom: 100%;
  }
  :global(.ci-tip-box) {
    display: block;
    margin-top: 4px;
    padding: 6px 10px;
    border-radius: 6px;
    background: var(--surface);
    border: 1px solid var(--border);
    box-shadow: var(--shadow);
    color: var(--ink-2);
    font-size: 0.6875rem;
    line-height: 1.4;
  }
  :global(.ci-tip[data-above] .ci-tip-box) {
    margin-top: 0;
    margin-bottom: 4px;
  }
  :global(.ci-tip-summary) {
    display: block;
    margin-bottom: 4px;
    color: var(--ink);
    font-weight: 600;
  }
  :global(.ci-tip-row) {
    display: flex;
    align-items: center;
    gap: 6px;
    font-variant-numeric: tabular-nums;
  }
  :global(.ci-tip-row .check-glyph) {
    flex: none;
  }
  /* Each row wears the pipeline dialog's colour for its state (#6099): the same
     tokens as .pipeline-check-status in /style.css, never a second palette. The
     glyph strokes in currentColor, so it follows. The glyph and the word stay,
     so colour is never the only cue, and a forced-colours page drops the colour
     for system ones. Not started has no dialog state, so it keeps the box's ink. */
  :global(.ci-tip-row[data-kind="passed"]) {
    color: var(--good);
  }
  :global(.ci-tip-row[data-kind="failed"]) {
    color: var(--critical);
  }
  :global(.ci-tip-row[data-kind="running"]) {
    color: var(--warning);
  }
  :global(.ci-tip-row[data-kind="waiting"]),
  :global(.ci-tip-row[data-kind="unreported"]),
  :global(.ci-tip-row[data-kind="held"]) {
    color: var(--queued);
  }
  :global(.ci-tip-row[data-kind="cancelled"]),
  :global(.ci-tip-row[data-kind="unknown"]) {
    color: var(--ink-2);
  }
  :global(.ci-tip-row[data-kind="skipped"]) {
    color: var(--ink-3);
  }

  /* A press lands on the button itself, never on a glyph or count inside it. A
     poll changes those in place, and a browser drops the click when the node
     that was pressed has gone. */
  :global(button.ci-pill > *) {
    pointer-events: none;
  }
  :global(button.ci-pill > .ci-tip) {
    pointer-events: auto;
  }

  /* A link pill underlines on hover rather than dimming: a filter would take
     the failed pill's text from 4.68:1 to about 4.53:1, and the underline
     leaves the colours, and so the contrast, as they are. */
  :global(a.ci-pill:hover) {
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

  /* The one count, reserved whether or not it is drawn. */
  :global(.ci-count) {
    flex: none;
    box-sizing: border-box;
    width: var(--ci-count);
    font-size: 0.6875rem;
    font-weight: 500;
    font-variant-numeric: tabular-nums;
    color: var(--ink-2);
  }

  /* The cell was narrower than the full slot (a large root font size): the
     count gives up its column and the capsule takes the whole width, so the
     word still fits. The name carries the count either way. */
  @container (width < calc(6.25rem + 4px + 2.5rem)) {
    :global(.ci-pill) {
      --ci-track: 100%;
      gap: 0;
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
     behind the word and the count sits before it, as wide as its digits and no
     wider, so the pill stays as short as it can on a phone. */
  :global(.linked-pr .ci-count) {
    width: auto;
    align-self: center;
    /* Before the state, so the state stays the pill's right segment. */
    order: -1;
  }
  /* A settled pill is its word alone: no count, none of its padding, and no
     fill, as before. Only a run that is going draws them. */
  :global(.linked-pr .ci-count[data-count=""]),
  :global(.linked-pr .ci-pill:has(.ci-count[data-count=""]) .ci-fill),
  :global(.linked-pr .ci-pill:has(.ci-count[data-count=""]) .ci-label-over) {
    display: none;
  }
  /* A link names itself from its text, and the count is no word of that name,
     so the style draws it from the attribute, as with the word on the fill. */
  :global(.linked-pr .ci-count::after) {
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
