import type { ForgeNotification } from './forge-notifications.js';

// The words on the "Needs you" chip of a row (#8876), worked out here once for
// every page and the details pop-up.

const WORDS = {
  reviewRequest: 'Review requested',
  assigned: 'Assigned to you',
  mention: 'Mentions you',
} as const;

const ORDER = ['reviewRequest', 'assigned', 'mention'] as const;

export type NoticedItem = { forge: string; repo: string; number: number };

/** Several phrases as one sentence: only the first keeps its capital. */
export function joined(phrases: string[]): string | null {
  const [first, ...rest] = phrases;
  if (!first) return null;
  return [
    first,
    ...rest.map((p) => p.charAt(0).toLowerCase() + p.slice(1)),
  ].join(', ');
}

/** Null when no open, unhidden notification is about the item. */
export function noticeMarkLabel(
  notifications: readonly ForgeNotification[],
  item: NoticedItem,
): string | null {
  const kinds = new Set(
    notifications
      .filter(
        (n) =>
          !n.hidden &&
          n.forge === item.forge &&
          n.fullName === item.repo &&
          n.number === item.number,
      )
      .flatMap((n) => n.kinds),
  );
  return joined(ORDER.filter((k) => kinds.has(k)).map((k) => WORDS[k]));
}
