// Components drawn into DOM the board builds by hand, and let go of with it.
// Svelte holds on to a mount's target until it is unmounted, so a node thrown
// away with innerHTML or replaceWith would stay in memory.

import { type ComponentProps, mount, tick, unmount } from 'svelte';
import type { StripChip } from '../strip-chip.js';
import AttrChips from './AttrChips.svelte';
import type { AttrChipModel, AttrIconName } from './attr-chip-model.js';
import CiPill from './CiPill.svelte';
import { listenCiPill } from './ci-pill-tip.js';
import MergeState from './MergeState.svelte';
import { type MergeFacts, mergeParts } from './merge-state.js';
import StatusBlock from './StatusBlock.svelte';
import StripChips from './StripChips.svelte';

export function createDrawnParts() {
  // A host can take more than one part: the dialog header's merge state and its
  // chips can share one.
  const drawn = new Map<HTMLElement, ReturnType<typeof mount>[]>();
  function keep(host: HTMLElement, part: ReturnType<typeof mount>) {
    const parts = drawn.get(host);
    if (parts) parts.push(part);
    else drawn.set(host, [part]);
  }
  function release(host: HTMLElement) {
    const parts = drawn.get(host);
    if (!parts) return;
    drawn.delete(host);
    for (const part of parts) void unmount(part);
  }

  return {
    keep,
    release,
    /** Draws what is inside a status block into `host`, and hands back the slot
     * for the button under its words, or null when there is none. */
    drawStatusBlock(
      host: HTMLElement,
      props: ComponentProps<typeof StatusBlock>,
    ) {
      keep(host, mount(StatusBlock, { target: host, props }));
      return host.querySelector<HTMLElement>(
        ':scope > .status-area-text > .status-area-fix',
      );
    },
    /** Draws the merge state at the end of `host`; nothing when there is none. */
    drawMerge(host: HTMLElement, facts: MergeFacts) {
      const merge = mergeParts(facts);
      if (!merge) return;
      keep(host, mount(MergeState, { target: host, props: { merge } }));
    },
    /** Draws attribute chips at the end of `host`; nothing when there are none,
     * so an empty cluster stays empty. */
    drawChips(host: HTMLElement, chips: AttrChipModel[]) {
      if (chips.length === 0) return;
      keep(host, mount(AttrChips, { target: host, props: { chips } }));
    },
    /** Draws a CI pill at the end of `host`. The props are plain values: a
     * row's pill stays as it was drawn until the board draws the row again. */
    drawCi(host: HTMLElement, props: ComponentProps<typeof CiPill>) {
      keep(host, mount(CiPill, { target: host, props }));
      // The pill listens in the turn it is drawn. Not by flushSync: that runs
      // every waiting update in the middle of the board's redraw, and an error
      // in any of them would stop the rows.
      listenCiPill(
        host.lastElementChild as HTMLElement,
        props.onopen,
        props.wire,
      );
    },
    /** Call once nodes have been taken off the page. */
    prune() {
      for (const host of drawn.keys()) if (!host.isConnected) release(host);
    },
    destroy() {
      for (const host of drawn.keys()) release(host);
    },
  };
}

// The details dialog's header and status block, and the Rebase all strip. The
// page builds a header and the dialog adopts it a flush later, and may be built
// one it never shows; the same goes for the status block, which is built again
// to compare on every update. So building releases nothing: after the flush,
// whatever is off the page goes, which is a part another took the place of, or
// one never used.
export function createHeaderParts() {
  const parts = createDrawnParts();
  const pruneAfterAdoption = () => void tick().then(parts.prune);

  return {
    drawStatusBlock(
      host: HTMLElement,
      props: ComponentProps<typeof StatusBlock>,
    ) {
      const slot = parts.drawStatusBlock(host, props);
      pruneAfterAdoption();
      return slot;
    },
    drawMerge(host: HTMLElement, facts: MergeFacts) {
      parts.drawMerge(host, facts);
      pruneAfterAdoption();
    },
    drawChips(host: HTMLElement, chips: AttrChipModel[]) {
      parts.drawChips(host, chips);
      pruneAfterAdoption();
    },
    drawCi(host: HTMLElement, props: ComponentProps<typeof CiPill>) {
      parts.drawCi(host, props);
      pruneAfterAdoption();
    },
    /** Replaces everything in `list` with the strip's count chips. */
    drawStripChips(
      list: HTMLElement,
      chips: (StripChip & { glyph?: AttrIconName })[],
    ) {
      parts.release(list);
      list.replaceChildren();
      parts.keep(list, mount(StripChips, { target: list, props: { chips } }));
    },
    destroy: parts.destroy,
  };
}
