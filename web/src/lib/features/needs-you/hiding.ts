// Hiding "Needs you" items: the two writes, what was asked for while the lists
// have not caught up, and the words for it. Only the card reads this: a hidden
// item still counts everywhere else.

import type { Retyped, Schema } from '#lib/data/api.js';

export type HideItem = Schema<'NeedsYouItem'>;
export type HideKind = HideItem['kind'];

// The hiding fields every item of every list carries.
type HidingFields = {
  hideId?: string;
  hidden?: boolean;
  hiddenUntil?: string | null;
};
export type Hiding = Retyped<'SecretAlert', HidingFields> &
  Retyped<'AccessChange', HidingFields> &
  Retyped<'ExpiringAccessToken', HidingFields> &
  Retyped<'VulnerabilityReport', HidingFields> &
  Retyped<'PushMirror', HidingFields> &
  Retyped<'ForgeNotification', HidingFields> &
  Retyped<'OfflineRunner', HidingFields> &
  Retyped<'MainBranchDeployment', HidingFields>;

type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

// The most items one request may name.
const PER_REQUEST = 100;
const DAY = 86_400_000;
// How far a server clock ahead of the browser's may be before a hide reads a
// day longer than was asked for.
const SKEW = 600_000;

async function send(
  action: 'hide' | 'unhide',
  items: HideItem[],
  days: number | undefined,
  post: Fetch,
): Promise<boolean> {
  try {
    for (let at = 0; at < items.length; at += PER_REQUEST) {
      const res = await post(`/api/v1/needs-you/${action}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          items: items.slice(at, at + PER_REQUEST),
          days,
        }),
      });
      if (!res.ok) return false;
    }
    return true;
  } catch {
    return false;
  }
}

// Hides the items, for so many days or until restored. True when the server
// kept it.
export const hideNeedsYou = (
  items: HideItem[],
  days: number | undefined,
  post: Fetch = (url, init) => fetch(url, init),
) => send('hide', items, days, post);

export const unhideNeedsYou = (
  items: HideItem[],
  post: Fetch = (url, init) => fetch(url, init),
) => send('unhide', items, undefined, post);

// What was asked for one item here, pending until the server has answered.
export type Override = { hidden: boolean; until?: string; pending: boolean };

export function resolveHiding(
  server: Hiding,
  override?: Override,
): { hidden: boolean; until: string | undefined } {
  return override
    ? { hidden: override.hidden, until: override.until }
    : { hidden: !!server.hidden, until: server.hiddenUntil ?? undefined };
}

export const isSettled = (server: Hiding, override: Override) =>
  !override.pending && !!server.hidden === override.hidden;

export const inDays = (days: number, now: number) =>
  new Date(now + days * DAY).toISOString();

export function backIn(until: string | undefined, now: number): string {
  if (!until) return 'Hidden';
  const days = Math.max(1, Math.ceil((Date.parse(until) - now - SKEW) / DAY));
  return `Hidden · back in ${days} ${days === 1 ? 'day' : 'days'}`;
}

export const KIND_PLURALS: Record<HideKind, string> = {
  secretAlert: 'leaked secrets',
  vulnerabilityReport: 'vulnerability reports',
  offlineRunner: 'offline runners',
  failedDeployment: 'failed deployments',
  accessChange: 'access changes',
  pushMirror: 'failing push mirrors',
  scheduledFailure: 'failed scheduled runs',
  notification: 'forge notifications',
  expiringToken: 'expiring access tokens',
  approval: 'waiting approvals',
  missedSchedule: 'missed scheduled runs',
  inactiveSchedule: 'schedules turned off for inactivity',
};

// What a hide is told as. `kind` is given when the items are all of one kind.
export function hiddenSentence(
  names: string[],
  days?: number,
  kind?: HideKind,
): string {
  const what =
    names.length === 1
      ? names[0]
      : `${names.length} ${kind ? KIND_PLURALS[kind] : 'items'}`;
  return `Hid ${what}${days ? ` for ${days} days` : ''}.`;
}
