// What the live stream's named events do to the snapshot the page holds
// (#5255). A `subject` event carries one pull request, issue or main branch,
// or says it is gone; a `board` event carries every fact that belongs to no
// single subject. The backend only reports facts: this is where the page
// decides what they change. Entries the event doesn't name stay the very
// same objects, so the board's row diff finds nothing to redraw for them.
import type { Schema } from './api.js';

type Subject = {
  forge: string;
  repo?: string;
  fullName?: string;
  number?: number;
  branch?: string;
  updatedAt?: string;
  [field: string]: unknown;
};

// The part of a dashboard snapshot the events touch.
export type StreamSnapshot = {
  generatedAt: string;
  pullRequests?: Subject[];
  issues?: Subject[];
  mainBranchPage?: { branches?: Subject[] };
  mainBranches?: { branches?: Subject[] };
  [fact: string]: unknown;
};

// A `subject` event as the stream sends it. `kind` is left a string: a kind
// this page doesn't know is ignored, not rejected.
export type SubjectEvent = Pick<
  Schema<'SubjectEvent'>,
  'forge' | 'repo' | 'number' | 'branch' | 'removed'
> & {
  kind: string;
  pullRequest?: unknown;
  issue?: unknown;
  mainBranch?: unknown;
};

// Every field of the dashboard that is not a subject list, by the contract's
// own names, so a field added to it fails the type check until it is here.
const BOARD_KEYS = [
  'generatedAt',
  'forges',
  'sharedFailure',
  'firstRefreshDone',
  'openIssueCount',
  'settingsHiddenIssueCount',
  'hideDependencyDashboard',
  'ignoredTitlesSet',
  'navCounts',
  'countsByKind',
  'repos',
  'webhookOriginProblem',
  'hiddenDrafts',
  'hiddenDraftsByPage',
  'hiddenDraftsByKind',
  'hiddenPullRequests',
  'autoMerged',
  'queuedActions',
  'readIntervalSeconds',
  'recentlyStarted',
] as const satisfies readonly (keyof Schema<'BoardFacts'>)[];

const sameSubject = (a: Subject, b: Subject): boolean =>
  a.forge === b.forge &&
  (a.repo ?? a.fullName) === (b.repo ?? b.fullName) &&
  a.number === b.number &&
  a.branch === b.branch;

// Lists run newest activity first, as the server sends them.
function place(list: Subject[], next: Subject): Subject[] {
  const at = list.findIndex((s) => sameSubject(s, next));
  if (at >= 0 && list[at]?.updatedAt === next.updatedAt) {
    return list.map((s, i) => (i === at ? next : s));
  }
  const rest = at >= 0 ? list.filter((_, i) => i !== at) : list;
  const time = Date.parse(next.updatedAt ?? '');
  const before = rest.findIndex((s) => Date.parse(s.updatedAt ?? '') < time);
  const index = Number.isNaN(time) || before < 0 ? rest.length : before;
  return [...rest.slice(0, index), next, ...rest.slice(index)];
}

function change(
  list: Subject[] | undefined,
  event: SubjectEvent,
  data: Subject | undefined,
): Subject[] | undefined {
  const named: Subject = {
    forge: event.forge,
    repo: event.repo,
    number: event.number,
    branch: event.branch,
  };
  const current = list ?? [];
  if (event.removed) {
    const left = current.filter((s) => !sameSubject(s, named));
    return left.length === current.length ? list : left;
  }
  return data ? place(current, data) : list;
}

// The snapshot with the one subject the event names changed, added or removed.
// The input is not modified; an event that changes nothing returns it as it is.
export function applySubjectEvent(
  snapshot: StreamSnapshot,
  event: SubjectEvent,
): StreamSnapshot {
  if (event.kind === 'pullRequest') {
    const pullRequests = change(
      snapshot.pullRequests,
      event,
      event.pullRequest as Subject | undefined,
    );
    return pullRequests === snapshot.pullRequests
      ? snapshot
      : { ...snapshot, pullRequests };
  }
  if (event.kind === 'issue') {
    const issues = change(
      snapshot.issues,
      event,
      event.issue as Subject | undefined,
    );
    return issues === snapshot.issues ? snapshot : { ...snapshot, issues };
  }
  if (event.kind === 'mainBranch') {
    let next = snapshot;
    // The rows arrive under both names while the page reads the older one.
    for (const key of ['mainBranchPage', 'mainBranches'] as const) {
      const rows = snapshot[key];
      // A server that sends no mainBranches gets none made up.
      if (key === 'mainBranches' && !rows) continue;
      // A main branch is named by its branch, never by a number.
      const branches = change(
        rows?.branches,
        { ...event, number: undefined },
        event.mainBranch as Subject | undefined,
      );
      if (branches !== rows?.branches) {
        next = { ...next, [key]: { ...rows, branches } };
      }
    }
    return next;
  }
  return snapshot;
}

// The snapshot with its subject-less facts replaced by the event's: the event
// carries the whole set, so a fact it leaves out is gone.
export function applyBoardFacts(
  snapshot: StreamSnapshot,
  facts: Partial<Schema<'BoardFacts'>>,
): StreamSnapshot {
  const next: StreamSnapshot = { ...snapshot };
  for (const key of BOARD_KEYS) delete next[key];
  return { ...next, ...facts } as StreamSnapshot;
}

// The snapshot after the server took a Hide or a Restore of this pull request:
// what the next read would say about it and the hidden count.
export function applyHidden(
  snapshot: StreamSnapshot,
  pull: Subject,
  hidden: boolean,
): StreamSnapshot {
  const { forge, repo = '', number } = pull;
  const next = applySubjectEvent(snapshot, {
    kind: 'pullRequest',
    forge: forge as SubjectEvent['forge'],
    repo,
    number,
    removed: hidden,
    pullRequest: pull,
  });
  const count = Number(snapshot.hiddenPullRequests ?? 0) + (hidden ? 1 : -1);
  return { ...next, hiddenPullRequests: Math.max(0, count) };
}
