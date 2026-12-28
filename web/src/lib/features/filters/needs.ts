// The "Needs you" filter of Pull requests, Bot pull requests and Issues (#8877).
// The rows it keeps are the marked ones, and only the page knows those, so the
// page says here what it knows.

import type { NoticedItem } from '../../row-marks.js';

// A filtered row may carry no number. Such a row is never marked.
export type NeedsItem = Omit<NoticedItem, 'number'> & { number?: number };

export type NeedsKnowledge = {
  marked: (item: NeedsItem) => boolean;
  // Why the notifications could not be read, else empty.
  unread: string;
};

// Undefined until a read of the notifications has answered.
let known: NeedsKnowledge | undefined;

export function setNeedsKnowledge(next: NeedsKnowledge | undefined): void {
  known = next;
}

export const needsKnowledge = () => known;

// Every row passes until it is known which are marked, so a saved pick never
// empties a list that is still loading.
export const matchesNeeds = (item: NeedsItem, pick: string | undefined) =>
  pick !== 'you' || !known || known.marked(item);

// What an emptied list may say about the pick: never that nothing needs you
// while the notifications are loading or could not be read.
export function needsAnswer(): { nothing?: string; unread?: string } {
  if (!known) return {};
  return known.unread
    ? { unread: known.unread }
    : { nothing: 'Nothing needs you' };
}
