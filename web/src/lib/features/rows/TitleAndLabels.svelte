<!--
@component
The start of a row's Title cell: the button that opens the row's dialog and up
to three label chips. The row draws the cell and puts its pills after these,
and the one-line row and a phone move more nodes in after those, so no
whitespace sits between elements.
-->
<script lang="ts">
  import type { DetailsRef } from "#lib/details-cache.js";
  import type { FilterableItem } from "#lib/filters.js";
  import { labelChipColor, labelTextColor } from "#lib/label-color.js";
  import { parsePick } from "#lib/label-filter.js";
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

  const picked = $derived(parsePick(activeLabel));
  const shownLabels = $derived((item.labels || []).slice(0, 3));
  // By name, so a chip that stays keeps its button when the row is drawn again.
  const chipKeys = $derived(uniqueKeys(shownLabels.map((label) => label.name)));
  const chips = $derived(
    shownLabels.map((label, i) => {
      const active = picked.includes(label.name.toLowerCase());
      const color = labelChipColor(label.color);
      // The active state has its own accent styling (.label-chip.active): a
      // per-label background would fight with it as a signal.
      const style =
        color && !active
          ? `background-color: #${color}; border-color: #${color}; color: ${labelTextColor(color)}`
          : undefined;
      return { key: chipKeys[i], name: label.name, active, style };
    }),
  );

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
</button>{#each chips as chip (chip.key)}<button
    type="button"
    class={chip.active ? "label-chip active" : "label-chip"}
    style={chip.style}
    aria-label="Filter by label: {chip.name}"
    aria-pressed={chip.active}
    onclick={() => onLabelClick(chip.name)}
  >
    {chip.name}
  </button>{/each}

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
    background: var(--surface-sunken);
    border: 1px solid var(--border);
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
  :global(.label-chip.active):where(*) {
    background: var(--accent);
    color: var(--accent-ink);
    border-color: var(--accent);
  }
</style>
