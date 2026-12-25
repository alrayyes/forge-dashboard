// Components drawn into DOM the board builds by hand, and let go of with it.
// Svelte holds on to a mount's target until it is unmounted, so a node thrown
// away with innerHTML or replaceWith would stay in memory.

import { type ComponentProps, mount, tick, unmount } from 'svelte';
import type { ShippedModel } from '../shipped-in.js';
import AttrChips from './AttrChips.svelte';
import type { AttrChipModel } from './attr-chip-model.js';
import CiPill from './CiPill.svelte';
import { listenCiPill } from './ci-pill-listen.js';
import LockedReason from './LockedReason.svelte';
import MergeState from './MergeState.svelte';
import MilestoneChip from './MilestoneChip.svelte';
import { type MergeFacts, mergeParts } from './merge-state.js';
import ShippedPill from './ShippedPill.svelte';
import StatusBlock from './StatusBlock.svelte';

export function createDrawnParts() {
  // A host can hold more than one part, though the page gives each its own today.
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
    /** Draws an issue's milestone chip at the end of `host`. */
    drawMilestone(
      host: HTMLElement,
      props: ComponentProps<typeof MilestoneChip>,
    ) {
      keep(host, mount(MilestoneChip, { target: host, props }));
    },
    /** Draws a locked button's reason and its info button at the end of `host`. */
    drawLockedReason(
      host: HTMLElement,
      props: ComponentProps<typeof LockedReason>,
    ) {
      keep(host, mount(LockedReason, { target: host, props }));
    },
    /** Draws every release that shipped the item at the end of `host`. */
    drawShipped(host: HTMLElement, model: ShippedModel | null) {
      if (!model) return;
      keep(
        host,
        mount(ShippedPill, { target: host, props: { model, all: true } }),
      );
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

// The details dialog's header and status block. The
// page builds a header and the dialog adopts it a flush later, and may be built
// one it never shows; the same goes for the status block, which is built again
// to compare on every update. So building releases nothing: after the flush,
// whatever is off the page goes, which is a part another took the place of, or
// one never used.
export function createHeaderParts() {
  const parts = createDrawnParts();
  const pruneAfterAdoption = () => void tick().then(parts.prune);

  const header = {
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
    drawMilestone(
      host: HTMLElement,
      props: ComponentProps<typeof MilestoneChip>,
    ) {
      parts.drawMilestone(host, props);
      pruneAfterAdoption();
    },
    /** A header's own part of the attribute tier: the group the dialog adopts,
     * with its chips and, for an issue in a milestone, the milestone's chip. */
    cluster(
      name: string,
      chips: AttrChipModel[],
      milestone?: ComponentProps<typeof MilestoneChip> | null,
      shipped?: ShippedModel | null,
    ) {
      const cluster = document.createElement('div');
      cluster.className = 'attr-cluster';
      cluster.setAttribute('role', 'group');
      cluster.setAttribute('aria-label', name);
      header.drawChips(cluster, chips);
      if (milestone) header.drawMilestone(cluster, milestone);
      header.drawShipped(cluster, shipped ?? null);
      return cluster;
    },
    drawShipped(host: HTMLElement, model: ShippedModel | null) {
      parts.drawShipped(host, model);
      pruneAfterAdoption();
    },
    drawCi(host: HTMLElement, props: ComponentProps<typeof CiPill>) {
      parts.drawCi(host, props);
      pruneAfterAdoption();
    },
    destroy: parts.destroy,
  };
  return header;
}
