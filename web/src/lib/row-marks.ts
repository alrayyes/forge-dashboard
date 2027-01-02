import type { ForgeNotification } from './data/forge-notifications.js';

// The words on the "Needs you" chip of a row (#8876), worked out here once for
// every page and the details pop-up.

const WORDS = {
  reviewRequest: 'Review requested',
  assigned: 'Assigned to you',
  mention: 'Mentions you',
} as const;

const ORDER = ['reviewRequest', 'assigned', 'mention'] as const;

export type Waiting = {
  hidden?: boolean;
  runs: readonly { deployment: boolean }[];
};

export type NoticedItem = {
  forge: string;
  repo: string;
  number: number;
  approval?: Waiting;
};

/** The runs and deployments waiting, counted: "Run", "2 deployments",
 * "1 run and 1 deployment". The mark and the Needs you line both say it. */
export function waitingWhat(runs: Waiting['runs']): string {
  const deploys = runs.filter((r) => r.deployment).length;
  const held = runs.length - deploys;
  if (held && deploys)
    return `${held} ${held === 1 ? 'run' : 'runs'} and ${deploys} ${deploys === 1 ? 'deployment' : 'deployments'}`;
  if (deploys) return deploys === 1 ? 'Deployment' : `${deploys} deployments`;
  return held === 1 ? 'Run' : `${held} runs`;
}

/** The mark's words for an approval, none once its line is hidden (#9037). */
export const approvalWords = (approval?: Waiting): string[] =>
  approval && !approval.hidden
    ? [`${waitingWhat(approval.runs)} awaiting approval`]
    : [];

/** Several phrases as one sentence: only the first keeps its capital. */
export function joined(phrases: string[]): string | null {
  const [first, ...rest] = phrases;
  if (!first) return null;
  return [
    first,
    ...rest.map((p) => p.charAt(0).toLowerCase() + p.slice(1)),
  ].join(', ');
}

/** Null when nothing about the item waits on the person. */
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
  return joined([
    ...ORDER.filter((k) => kinds.has(k)).map((k) => WORDS[k]),
    ...approvalWords(item.approval),
  ]);
}
