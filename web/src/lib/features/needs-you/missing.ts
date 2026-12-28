// What the page says about lists the server couldn't read. The one home for
// that wording.

import type { Schema } from '#lib/data/api.js';

export type NeedsYouList = Schema<'NeedsYouList'>;

const NAMES: Record<NeedsYouList, string> = {
  'leaked-secrets': 'leaked secrets',
  'vulnerability-reports': 'vulnerability reports',
  'offline-runners': 'offline runners',
  'access-changes': 'access changes',
  'push-mirrors': 'push mirrors',
  'forge-notifications': 'mentions, assignments or review requests',
  'main-branches': 'failed deployments',
  'access-tokens': 'expiring access tokens',
};

const joined = (names: string[]) =>
  names.length < 2
    ? (names[0] ?? '')
    : `${names.slice(0, -1).join(', ')} or ${names.at(-1)}`;

// A read that fails can leave the lines of the last one that worked, so what
// follows says whether those on screen may be old. `stillShown` says whether a
// list has a line on screen.
export function missingSentence(
  unread: readonly NeedsYouList[],
  stillShown: (list: NeedsYouList) => boolean,
  anyShown: boolean,
): string {
  if (unread.length === 0) return '';
  const first = `Couldn’t check for ${joined(unread.map((list) => NAMES[list]))}.`;
  const old = unread.filter(stillShown).length;
  if (old === 0) return anyShown ? `${first} The rest is shown.` : first;
  return old === unread.length
    ? `${first} The ones shown may be out of date.`
    : `${first} Some of those shown may be out of date.`;
}
