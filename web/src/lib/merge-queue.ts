// The words about a pull request's place in a merge queue (#8765). The
// server sends the facts (queued or dropped, position, why); this words them,
// naming the forge as the server does.
// No DOM here beyond the dialog's block.

import type { PullRequestItem } from '#lib/data/wire.js';
import { el } from '#lib/ui/dom.js';
import type { Chip } from '#lib/wait-chip.js';

export type MergeQueuePlace = NonNullable<PullRequestItem['mergeQueuePlace']>;

const LABEL = 'In merge queue';
const WITHOUT = 'Dropped from the merge queue without merging';

const DROPPED = new Map<string, string>([
  ['checks_failed', `${WITHOUT}: its checks failed there.`],
  ['timeout', `${WITHOUT}: its checks didn't finish in time.`],
  ['conflict', `${WITHOUT}: it conflicts with what's ahead of it.`],
  ['branch_rule', `${WITHOUT}: a branch rule stopped it.`],
  ['cleared', `${WITHOUT}: the queue was cleared.`],
  ['removed', 'Someone removed it from the merge queue.'],
]);

export function isQueued(item: Pick<PullRequestItem, 'mergeQueuePlace'>) {
  return item.mergeQueuePlace?.state === 'queued';
}

export function isDropped(item: Pick<PullRequestItem, 'mergeQueuePlace'>) {
  return item.mergeQueuePlace?.state === 'dropped';
}

export function droppedReason(
  { reason }: MergeQueuePlace,
  forge: string,
): string {
  if (!reason || reason === 'none')
    return `${WITHOUT}. ${forge} gave no reason.`;
  return DROPPED.get(reason) ?? `${WITHOUT}. Open it on ${forge} to see why.`;
}

function next({ unmergeable }: MergeQueuePlace, forge: string): string {
  return unmergeable
    ? `${forge} can't merge it as it stands. Open it on ${forge}.`
    : `${forge} merges it when its turn comes and its checks pass there.`;
}

function positionOf({ position }: MergeQueuePlace): string {
  return position ? `Position ${position}` : '';
}

export function queuedChip(place: MergeQueuePlace, forge: string): Chip {
  return {
    state: 'waiting',
    icon: 'hourglass',
    label: LABEL,
    detail: positionOf(place),
    tooltip: next(place, forge),
    showAgo: false,
    countdown: false,
  };
}

// The same, as a block in the details dialog, where the switches were.
export function queuedDetails(
  place: MergeQueuePlace,
  forge: string,
): HTMLElement {
  const block = el('p', 'details-merge-queue');
  block.appendChild(el('strong', '', LABEL));
  const position = positionOf(place);
  if (position) block.appendChild(el('span', '', `${position}.`));
  block.appendChild(el('span', '', next(place, forge)));
  return block;
}
