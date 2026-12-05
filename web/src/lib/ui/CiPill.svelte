<!--
@component
The CI pill every board draws: a button that opens the pipeline when it has
`onopen`, a plain badge when it has not. ciPillModel() decides what it says. A
new model replaces what is inside the pill and keeps the pill itself, so focus,
hover and a click that a redraw lands in the middle of stay where they are.
While the forge can't be asked, `earlier` marks it as an earlier answer: as its
tooltip, and for a screen reader in its name or after its words.
-->
<script lang="ts">
  import { untrack } from "svelte";
  import { CHECK_KIND_GLYPH } from "../check-counts.js";
  import { CHECK_GLYPHS } from "../check-glyphs.js";
  import CheckGlyphs from "./CheckGlyphs.svelte";
  import type { CiPillDraw } from "./ci-pill-model.js";
  import { listenCiPill } from "./ci-pill-tip.js";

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

  let segmented = $derived(model.segments.length > 0);
  // A badge has no name of its own, so hidden lines say what it can't.
  let spoken = $derived(!onopen && announce);
  // The name contains the visible text (WCAG 2.5.3).
  let name = $derived(
    `${model.name}${model.name.endsWith(".") ? "" : "."} Open pipeline${earlier ? ` ${earlier}` : ""}`,
  );

  // The click reads `onopen` when it happens, so a redraw's own takes over.
  const listen = (element: HTMLElement) =>
    untrack(() =>
      listenCiPill(
        element,
        onopen ? (button) => onopen?.(button) : undefined,
        wire,
      ),
    );
</script>

<!-- No whitespace between the nodes: the pill's text and name are read from
     them. A badge's sighted word is hidden when a hidden line says it whole. -->
{#snippet inside()}{#key model}{#if model.rechecking}<span
        class="ci-recheck"
        aria-hidden="true"
      >
        Rechecking
      </span>{" "}{/if}{#if !segmented}{#if CHECK_GLYPHS[model.glyph]?.length}<CheckGlyphs
          state={model.glyph}
        />{:else}<span class="dot"></span>{/if}{model.word}{:else}<span
        class="ci-seg ci-seg-label"
        aria-hidden={spoken ? "true" : undefined}
      >
        <span class="ci-word">{model.word}</span>{#if model.live}<span
            class="ci-live"
            aria-hidden="true"
          >
            <CheckGlyphs state="running" />
          </span>{/if}
      </span>{#each model.segments as { kind, n }, i}{" "}<span
          class={`ci-seg ci-seg-${kind}`}
          data-tip={model.tips[i]}
          aria-hidden="true"
        >
          <CheckGlyphs state={CHECK_KIND_GLYPH[kind]} />{n}
        </span>{/each}{#if spoken}<span class="sr-only">
          {model.name}
        </span>{/if}{/if}{#if spoken && earlier}<span class="sr-only">
        {` ${earlier}`}
      </span>{/if}{/key}{/snippet}

{#if onopen}<button
    type="button"
    class={model.classes}
    {id}
    aria-label={name}
    data-claim={earlier ? "carried_over" : undefined}
    title={earlier || undefined}
    {@attach listen}
  >
    {@render inside()}
  </button>{:else}<span
    class={model.classes}
    data-claim={earlier ? "carried_over" : undefined}
    title={earlier || undefined}
    {@attach listen}
  >
    {@render inside()}
  </span>{/if}

<style>
  /* Plain :global(), with no :where() to scope by: the classes say exactly
     what these are, so the rules keep the specificity they had in
     /style.css. The glyph rules shared with the pipeline panel and the filter
     pills stay there, as do the one-line row's own rules for the pill. */
  :global(.ci-slot) {
    flex: none;
    width: 104px;
    display: flex;
  }
  :global(.ci-pill) {
    /* Above .title::after's stretched-link overlay, or the pill would be
       unreachable under it. */
    position: relative;
    z-index: 1;
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-size: 0.71875rem;
    font-weight: 500;
    padding: 4px 9px;
    border-radius: 999px;
    white-space: nowrap;
    font-family: inherit;
    border: none;
    /* The pill opens the pipeline (#1139): WCAG 2.5.8's 24px minimum. */
    min-height: 24px;
  }

  /* Only the button reads as one. A badge opens nothing (the no-checks pill,
     the details header, the Related band), so it keeps the default cursor. */
  :global(button.ci-pill) {
    cursor: pointer;
  }

  :global(a.ci-pill) {
    text-decoration: none;
  }

  :global(button.ci-pill:hover) {
    filter: brightness(0.95);
  }

  /* A press lands on the button itself, never on a glyph or count inside it. A
     poll redraws those in place, and a browser drops the click when the node
     that was pressed has gone. */
  :global(button.ci-pill > *) {
    pointer-events: none;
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

  :global(.ci-slot .ci-pill) {
    box-sizing: border-box;
    width: 100%;
  }
  /* Only the "No checks" badge still draws a dot; every other CI state has a
     glyph (#1563). */
  :global(.ci-pill .dot) {
    width: 7px;
    height: 7px;
    border-radius: 50%;
    flex: none;
  }
  :global(.ci-pill.success) {
    background: var(--good-bg);
    color: var(--good);
  }
  :global(.ci-pill.success .dot) {
    background: var(--good);
  }
  /* Failed is the strongest weight: bold, and ringed inside its own box so the
     ring never changes the size. Passed stays calm. */
  :global(.ci-pill.failure) {
    background: var(--critical-bg);
    color: var(--critical);
    font-weight: 700;
    box-shadow: inset 0 0 0 1px currentColor;
  }
  :global(.ci-pill.failure .dot) {
    background: var(--critical);
  }
  :global(.ci-pill.pending) {
    background: var(--warning-bg);
    color: var(--warning);
  }
  /* Cancelled (#1950): nothing broke, so the neutral pair, never critical. The
     word and the stop glyph carry it, not the colour. */
  :global(.ci-pill.cancelled) {
    background: var(--neutral-bg);
    color: var(--ink-2);
  }
  :global(.ci-pill.none) {
    background: var(--neutral-bg);
    color: var(--ink-3);
  }
  /* Unknown (#4063): a job nobody can grade is neither a pass nor a failure, and
     nothing says it is going, so the neutral pair the pipeline panel gives the
     state. The word and the question glyph carry it, not the colour. */
  :global(.ci-pill.unknown) {
    background: var(--neutral-bg);
    color: var(--ink-2);
  }
  :global(.ci-pill.none .dot) {
    background: var(--neutral);
  }

  /* Waiting for workflow approval (#1280): held, not broken, so the warning
     pair rather than critical. The words carry it, not the colour. */
  :global(.ci-pill.awaiting) {
    background: var(--warning-bg);
    color: var(--warning);
    /* The long words wrap inside the slot rather than widen it. */
    white-space: normal;
    text-align: left;
    border-radius: 14px;
    line-height: 1.2;
  }
  /* A CI pill with counts (#2004, #2074), Running, Passed or Failed: a capsule split into segments like the
     menu pills, the word Running and then one count per state that has any, each
     with its own glyph, so colour is never alone. It draws its own background
     (the neutral sunken one, not the warning tint) because the counts use the
     state colours, and web/src/lib/ci-pill-contrast.test.ts holds each of them to
     4.5:1 on it, which axe can't (it files these as incomplete). The slot grows
     to the pill for a row that has one, so the counts fit beside the word and
     are never clipped. */
  :global(.ci-slot:has(.ci-pill.segmented)) {
    width: max-content;
    min-width: 104px;
  }
  :global(.ci-pill.segmented) {
    padding: 0;
    gap: 0;
    overflow: hidden;
    background: var(--surface-sunken);
    box-shadow: inset 0 0 0 1px var(--border-strong);
    font-weight: 600;
    font-variant-numeric: tabular-nums;
  }
  :global(.ci-seg) {
    display: inline-flex;
    align-items: center;
    gap: 3px;
    align-self: stretch;
    padding: 0 6px;
  }
  :global(.ci-seg + .ci-seg) {
    border-left: 1px solid var(--border-strong);
  }
  :global(.ci-pill.segmented .check-glyph) {
    width: 12px;
    height: 12px;
  }
  :global(.ci-seg-label) {
    color: var(--warning);
  }
  /* The word and the ring take the pill's own state, so a Passed or Failed pill
     with counts reads in its own colours (#2074). */
  :global(.ci-pill.success .ci-seg-label) {
    color: var(--good);
  }
  :global(.ci-pill.unknown .ci-seg-label) {
    color: var(--ink-2);
  }
  :global(.ci-pill.failure .ci-seg-label) {
    color: var(--critical);
  }
  /* Cancelled with counts (#4323) is the same capsule, in the neutral ink the
     state already has: the ring is the one Unknown draws. */
  :global(.ci-pill.cancelled .ci-seg-label) {
    color: var(--ink-2);
  }
  :global(.ci-pill.success.segmented) {
    box-shadow: inset 0 0 0 1px var(--good);
  }
  :global(.ci-pill.unknown.segmented) {
    box-shadow: inset 0 0 0 1px var(--border-strong);
  }
  :global(.ci-pill.failure.segmented) {
    box-shadow: inset 0 0 0 1px var(--critical);
    /* Failed stays the strongest weight. */
    font-weight: 700;
  }
  /* A pass where every check was skipped did not pass anything, so it drops the
     green for the muted ink the skipped count already uses. */
  :global(.ci-pill.success.all-skipped),
  :global(.ci-pill.success.all-skipped .ci-seg-label) {
    color: var(--ink-2);
  }
  :global(.ci-pill.success.segmented.all-skipped) {
    box-shadow: inset 0 0 0 1px var(--border-strong);
  }
  :global(.ci-seg-passed) {
    color: var(--good);
  }
  /* Skipped was not needed, so it reads quieter than a pass. */
  :global(.ci-seg-skipped) {
    color: var(--ink-2);
  }
  :global(.ci-seg-running) {
    color: var(--warning);
  }
  /* A failed pill whose pipeline is still going: the amber of a running count
     beside the red word, so the failure stands and the run is seen as open. */
  :global(.ci-live) {
    display: inline-flex;
    align-items: center;
    color: var(--warning);
  }
  :global(.ci-seg-waiting) {
    color: var(--queued);
  }
  :global(.ci-seg-failed) {
    color: var(--critical);
  }
  /* Unknown, not started, cancelled and held are not outcomes the page can name
     as a pass or a failure, so they read in the quiet inks the dialog gives the
     same states (#4055). */
  :global(.ci-seg-unknown),
  :global(.ci-seg-notStarted),
  :global(.ci-seg-cancelled) {
    color: var(--ink-2);
  }
  /* The quiet cue for a pill whose values a finished check has outdated: its
     word and counts stay, in their own colours, and this line of small italic
     ink joins them. It is part of the pill, so a row never grows for it. It
     says nothing about which way the checks went, so it takes the neutral ink
     and not a state colour. */
  :global(.ci-recheck) {
    color: var(--ink-2);
    font-size: 0.65625rem;
    font-style: italic;
    font-weight: 500;
    padding-inline: 6px;
    align-self: center;
  }
  :global(.ci-pill:not(.segmented) .ci-recheck) {
    color: inherit;
    padding-inline: 0;
  }
  :global(.ci-seg-held) {
    color: var(--queued);
  }
  @media (width <= 760px) {
    /* The word goes on a phone and the glyphs and counts stay, so the pill is as
       narrow as it can be and the title keeps its two lines; the link's name
       still says its word. */
    :global(.ci-seg-label:not(:has(.ci-live))) {
      display: none;
    }
    /* A failed pill still going keeps its running marker, so a red row is not
       read as the final answer (#2968). */
    :global(.ci-seg-label .ci-word) {
      display: none;
    }
    :global(.ci-seg-label + .ci-seg) {
      border-left: 0;
    }
    /* A pill counting its checks keeps its words on a phone: they are the one
       cue that the counts are not final. */
    :global(.ci-pill.counting .ci-seg-label) {
      display: inline-flex;
    }
    :global(.ci-pill.counting .ci-seg-label .ci-word) {
      display: inline;
    }
  }
  /* The Passed and Failed pills on a pull request row keep their word on the
     phone card, as the design shows them ("Passed" and then the counts, #4502).
     The other pills (Running, Cancelled, unknown) keep the narrow form above. */
  @media (width <= 760px) {
    :global(.row .ci-pill.success .ci-seg-label),
    :global(.row .ci-pill.failure .ci-seg-label) {
      display: inline-flex;
    }
    :global(.row .ci-pill.success .ci-seg-label .ci-word),
    :global(.row .ci-pill.failure .ci-seg-label .ci-word) {
      display: inline;
    }
    :global(.row .ci-pill.success .ci-seg-label + .ci-seg),
    :global(.row .ci-pill.failure .ci-seg-label + .ci-seg) {
      border-left: 1px solid var(--border-strong);
    }
  }
  /* A long CI pill wraps its counts inside the row's status track, or the
     phone card, instead of running over the arrow or off the screen (#5118).
     On the one-line list the track first grows as far as the title can spare.
     The phone card's .state-group needs a max-width of its own for this. */
  :global(.row .status-cell .ci-slot:has(.ci-pill.segmented)) {
    max-width: 100%;
  }
  :global(.row .status-cell .segmented.ci-pill) {
    flex-wrap: wrap;
    max-width: 100%;
    border-radius: 12px;
  }
  /* A pill that carries its pull request's pipeline: the number, then the same
     badge the pull request's row draws, shrunk to sit inside the pill. */
  :global(.linked-pr.with-ci) {
    display: inline-flex;
    align-items: center;
    gap: 4px;
  }
  :global(.linked-pr .ci-pill) {
    min-height: 0;
    font-size: 0.65625rem;
    line-height: 1.4;
  }
  :global(.linked-pr .ci-pill.segmented),
  :global(.linked-pr .ci-pill.success.segmented.all-skipped) {
    box-shadow: none;
  }
  :global(.linked-pr .ci-pill:not(.segmented)) {
    padding: 0 4px;
  }
  /* The long words of a held run wrap rather than widen the pill past a phone. */
  :global(.linked-pr.with-ci:has(.ci-pill.awaiting)) {
    white-space: normal;
    text-align: left;
    border-radius: 12px;
    max-width: 100%;
  }
  /* The word stays on a phone, unlike on a row's own pill: the pill's name starts
     with the number and state, so a hidden word would leave the visible text
     out of the name (WCAG 2.5.3). */
  :global(.linked-pr .ci-seg-label),
  :global(.linked-pr .ci-seg-label .ci-word) {
    display: inline-flex;
  }
  :global(.linked-pr .ci-seg-label + .ci-seg) {
    border-left: 1px solid var(--border-strong);
  }
  :global(.linked-pr .ci-pill.awaiting) {
    background: transparent;
    border-radius: 0;
  }
  @media (width <= 760px) {
    /* A tap target on a phone (#1139). */
    :global(button.ci-pill) {
      min-height: 44px;
    }
  }
  /* #4422: what a CI pill's segment counts, on hover, keyboard focus and tap.
     One shared popover (the top layer, so a pill in a dialog is not covered and
     no row's overflow clips it); ci-pill-tip.ts places it inside the viewport.
     Same surface, ink and border as the other tooltips, so the contrast holds
     in both themes. */
  :global(.ci-pill-tip) {
    position: fixed;
    inset: auto;
    margin: 0;
    width: max-content;
    max-width: min(260px, calc(100vw - 16px));
    padding: 6px 9px;
    border: 1px solid var(--border-strong);
    border-radius: 6px;
    background: var(--surface);
    color: var(--ink);
    font-size: 0.71875rem;
    font-weight: 400;
    line-height: 1.35;
    box-shadow: var(--shadow);
    white-space: normal;
    overflow: visible;
  }
</style>
