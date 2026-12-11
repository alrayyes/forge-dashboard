<!--
@component
The start of a row's Title cell: the button that opens the row's dialog and up
to two label chips and a counted "+N" for the rest. The row draws the cell and
puts its pills after these, and the one-line row and a phone move more nodes in
after those, so no whitespace sits between elements.
-->
<script lang="ts">
  import type { DetailsRef } from "#lib/details-cache.js";
  import type { FilterableItem } from "#lib/filters.js";
  import { labelChipStyle } from "#lib/label-color.js";
  import { parsePick } from "#lib/label-filter.js";
  import { labelParts } from "#lib/label-name.js";
  import type { TitleHover } from "#lib/title-hover.js";
  import { dragGuard } from "#lib/ui/drag-guard.js";
  import { uniqueKeys } from "#lib/ui/unique-keys.js";

  interface Props {
    item: Pick<FilterableItem, "title" | "labels"> & { number: number };
    /** Stable, so a dialog can hand focus back after a redraw. */
    triggerId: string;
    /** The shared label filter: lowercase, one label or several joined. */
    activeLabel: string;
    detailsRef: DetailsRef;
    prefetch: { enter(ref: DetailsRef): void; leave(): void };
    titleHover: TitleHover;
    onOpen: (triggerId: string) => void;
    onLabelClick: (name: string) => void;
  }

  let {
    item,
    triggerId,
    activeLabel,
    detailsRef,
    prefetch,
    titleHover,
    onOpen,
    onLabelClick,
  }: Props = $props();

  const SHOWN = 2;
  const picked = $derived(parsePick(activeLabel));
  const allLabels = $derived(item.labels || []);
  // By name, so a chip that stays keeps its button when the row is drawn again.
  const chipKeys = $derived(uniqueKeys(allLabels.map((label) => label.name)));
  const chips = $derived(
    allLabels.map((label, i) => {
      const active = picked.includes(label.name.toLowerCase());
      // The active state has its own accent styling (.label-chip.active): a
      // dot beside it would fight with it as a signal.
      const style = active ? undefined : labelChipStyle(label.color);
      return {
        key: chipKeys[i],
        name: label.name,
        active,
        style,
        ...labelParts(label.name),
      };
    }),
  );
  const shown = $derived(chips.slice(0, SHOWN));
  // Nothing is hidden without a count: the rest are one press away.
  const hidden = $derived(chips.length - SHOWN);

  // The "+N" is a toggletip: a button that opens on click, tap, Enter or
  // Space, and never on hover. Escape or a press outside closes it, and focus
  // returns to the button after Escape.
  let moreButton: HTMLButtonElement | undefined = $state();
  let listOpen = $state(false);
  const popoverId = $derived(`${triggerId}-labels`);

  function close(refocus = false) {
    listOpen = false;
    if (refocus) moreButton?.focus();
  }

  $effect(() => {
    if (!listOpen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") close(true);
    };
    const onPress = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (target && moreButton?.contains(target)) return;
      if (target && document.getElementById(popoverId)?.contains(target))
        return;
      close();
    };
    const onMove = () => close();
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onPress);
    // The popover is placed from the button, so it closes if the page moves.
    document.addEventListener("scroll", onMove, true);
    window.addEventListener("resize", onMove);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onPress);
      document.removeEventListener("scroll", onMove, true);
      window.removeEventListener("resize", onMove);
    };
  });

  // In the top layer, so no row or list clips it, and placed under the button.
  function place(box: HTMLElement) {
    box.showPopover();
    const at = moreButton?.getBoundingClientRect();
    if (!at) return;
    const width = box.offsetWidth;
    const left = Math.max(8, Math.min(at.left, window.innerWidth - width - 8));
    box.style.left = `${left}px`;
    box.style.top = `${at.bottom + 4}px`;
  }

  function pick(name: string) {
    close();
    onLabelClick(name);
  }

  let wasDrag: ((event: MouseEvent) => boolean) | undefined;
  function guardDrag(button: HTMLElement) {
    wasDrag = dragGuard(button);
  }

  function open(event: MouseEvent) {
    if (wasDrag?.(event)) return;
    prefetch.leave();
    onOpen(triggerId);
  }

  // Stay on the title for a moment and its details are read early (#4194).
  const enter = () => prefetch.enter(detailsRef);
  const leave = () => prefetch.leave();

  // The whole title as hover text, while it is cut (on the visible text, not
  // the button: a second description would be announced twice).
  const words = $derived(item.title);
  function hoverText(text: HTMLElement) {
    titleHover.track(text, words);
  }
</script>

<!--
  The real, keyboard-focusable control is a "stretched link": .title::after
  makes the whole row clickable, without the row itself being a link that would
  nest the CI pill and label chips inside it.
  https://css-tricks.com/block-links-the-search-for-a-perfect-solution/
  The ellipsis is on the inner span: overflow: hidden on the button would clip
  its own overlay. The space after the number is real, so the visible text
  reads like the accessible name. The focus listener must be there at once:
  the board focuses a title in the same turn it draws it.
--><button
  type="button"
  class="title"
  id={triggerId}
  aria-label="#{item.number} {item.title}"
  {@attach guardDrag}
  onclick={open}
  onpointerenter={enter}
  onfocus={enter}
  onpointerleave={leave}
  onblur={leave}
>
  <span class="title-text" {@attach hoverText}>
    <span class="num">#{item.number}</span>
    {item.title}
  </span>
</button>{#snippet chipButton(
  chip: (typeof chips)[number],
  pickIt: (name: string) => void,
)}<button
    type="button"
    class={chip.active ? "label-chip active" : "label-chip"}
    style={chip.style}
    aria-label="Filter by label: {chip.name}"
    aria-pressed={chip.active}
    onclick={() => pickIt(chip.name)}
  >
    {#if chip.scope}<span class="label-scope">
        {chip.scope}
      </span>{/if}{chip.value}
  </button>{/snippet}{#each shown as chip (chip.key)}{@render chipButton(
    chip,
    onLabelClick,
  )}{/each}{#if hidden > 0}<button
    type="button"
    class="label-more"
    bind:this={moreButton}
    aria-label="{hidden} more {hidden === 1 ? 'label' : 'labels'}"
    aria-expanded={listOpen}
    aria-controls={listOpen ? popoverId : undefined}
    onclick={() => (listOpen = !listOpen)}
  >
    +{hidden}
  </button>{#if listOpen}<div
      id={popoverId}
      class="label-popover"
      popover="manual"
      role="group"
      aria-label="All labels"
      {@attach place}
    >
      {#each chips as chip (chip.key)}{@render chipButton(chip, pick)}{/each}
    </div>{/if}{/if}

<style>
  /* :global(...):where(*), as in AuthorAndTimes.svelte: the row layout rules in
     the global stylesheet (.row .title-cell and friends) still place these.
     The cell itself, .title-cell, is the row's, and its look stays there. */

  /* Deliberately no overflow:hidden on .title itself — .title::after's
     stretched overlay is this element's own generated content, and
     overflow:hidden on the generating box clips its own pseudo-element
     back down to that box's bounds (inset:0 still computes against .row,
     but the clip wins), which defeated the "click anywhere in the row"
     part of the stretched-link pattern below. The ellipsis truncation
     that needs overflow:hidden is on the inner .title-text span
     instead, where it can't clip the overlay. */
  :global(.title):where(*) {
    font-size: 0.84375rem;
    text-decoration: none;
    color: inherit;
    display: block;
    flex: 1 1 100%;
    min-width: 0;
  }
  /* The title is a <button>: drop the button chrome. */
  :global(button.title):where(*) {
    font: inherit;
    font-size: 0.84375rem;
    text-align: left;
    background: none;
    border: 0;
    padding: 0;
    cursor: pointer;
  }

  :global(.title-text):where(*) {
    /* Above the stretched overlay (.title::after), so the pointer reaches the
       text and the browser can show its hover text. A click on it still
       bubbles to the button. */
    position: relative;
    z-index: 1;
    display: block;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    overflow-wrap: break-word;
  }

  /* The "stretched link" pattern: .title is the one real, focusable control
     over the row, and this pseudo-element stretches it to cover the whole row
     (.row is the nearest `position: relative` ancestor) so clicking anywhere
     still opens the PR/issue — without the row itself being a link, which
     would make the CI pill and label chips invalid, inaccessible nested
     interactive elements. */
  :global(.title):where(*)::after {
    content: "";
    position: absolute;
    inset: 0;
  }

  :global(.title .num):where(*) {
    color: var(--ink-3);
    font-family: "IBM Plex Mono", monospace;
    font-size: 0.75rem;
    margin-right: 2px;
  }

  :global(.label-chip):where(*) {
    /* Above .title::after's stretched-link overlay, same reason as
       .ci-pill — otherwise the chip would be unreachable under it. */
    position: relative;
    z-index: 1;
    font-family: inherit;
    font-size: 0.65625rem;
    color: var(--ink-2);
    background: transparent;
    border: 1px dashed var(--border);
    border-radius: 999px;
    padding: 1px 7px;
    flex: none;
    cursor: pointer;
  }

  /* A label name has no length limit, so a chip wraps its text inside the
     cell at every width rather than running out of it (#3396). The details
     dialog's chips have the same rule in the global stylesheet (#3403). */
  :global(.label-chip):where(*) {
    max-width: 100%;
    white-space: normal;
    overflow-wrap: anywhere;
  }

  :global(.label-chip:focus-visible):where(*) {
    outline: 2px solid var(--accent);
    outline-offset: 1px;
  }
  /* The counted "+N": an outlined chip with a dashed edge and no dot, so it
     reads as "more" and not as a label. */
  :global(.label-more):where(*) {
    position: relative;
    z-index: 1;
    font-family: inherit;
    font-size: 0.65625rem;
    color: var(--ink-2);
    background: transparent;
    border: 1px dashed var(--border);
    border-radius: 999px;
    padding: 1px 7px;
    flex: none;
    cursor: pointer;
  }
  :global(.label-more:focus-visible):where(*) {
    outline: 2px solid var(--accent);
    outline-offset: 1px;
  }
  :global(.label-more[aria-expanded="true"]):where(*) {
    border-color: var(--accent);
  }

  /* Every label, listed. The chips inside wrap as they do in the row. */
  :global(.label-popover):where(*) {
    position: fixed;
    inset: auto;
    margin: 0;
    box-sizing: border-box;
    max-width: min(24rem, calc(100vw - 16px));
    max-height: 50vh;
    overflow: auto;
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    padding: 8px;
    color: var(--ink);
    background: var(--surface);
    border: 1px solid var(--border-strong);
    border-radius: 8px;
    box-shadow: 0 4px 16px rgb(0 0 0 / 0.18);
  }
  /* In the popover each chip is its own target, 24px tall (44px on a phone),
     so its hit area is the chip itself and never reaches a neighbour's. */
  :global(:root body .label-popover .label-chip) {
    display: inline-flex;
    align-items: center;
    min-height: 24px;
  }
  :global(:root body .label-popover .label-chip)::after {
    inset: 0;
  }
  @media (width <= 760px) {
    :global(:root body .label-popover .label-chip) {
      min-height: var(--tap, 44px);
    }
  }
  :global(.label-popover:not(:popover-open)):where(*) {
    display: none;
  }

  :global(.label-chip.active):where(*) {
    background: var(--accent);
    color: var(--accent-ink);
    border-color: var(--accent);
  }
</style>
