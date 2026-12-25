// The CI pills' counts (#2004, #2074): how many of a pull request's or a
// default branch's checks passed, are running, are waiting and failed. The
// server tallies them (`checks`); this orders and words them, the way the menu
// pills do, and only takes the skipped ones out of passed so they are drawn
// once. It never tallies a count itself.

import type { Schema } from './data/api.js';

// From api/openapi.yaml, which describes each count. `skipped` and `unknown`
// are optional here only: an older server does not send them, which reads as
// none.
type Counts = Schema<'CheckCounts'>;
export type CheckCounts = Omit<Counts, 'skipped' | 'unknown'> &
  Partial<Pick<Counts, 'skipped' | 'unknown'>> & {
    // Not on the wire: the part of waiting that nothing has reported, set by
    // the page's fold when the rest of waiting is called queued.
    unreported?: number;
  };

// A branch's tally: every job lands in exactly one count, so they add up. A
// branch has no failed run to leave jobs behind, so it never counts
// not-started ones. `queued` is inside `waiting`, so it is no count of its own:
// a fold says `reportsQueued` instead, and counts the `unreported` apart.
export type BranchCounts = Required<
  Omit<CheckCounts, 'notStarted' | 'queued' | 'unreported'>
> &
  Pick<CheckCounts, 'unreported'>;

export type CheckKind = Exclude<keyof CheckCounts, 'queued'>;

// The order the pill draws them in and the link's name reads them in: what is
// done, what is going, what has not started, then what broke.
const CHECK_KINDS: readonly CheckKind[] = [
  'passed',
  'skipped',
  'running',
  'waiting',
  'unreported',
  'notStarted',
  'failed',
  'unknown',
  'cancelled',
  'held',
];

export type CheckSegment = { kind: CheckKind; n: number };

// Whether a check is still running or waiting: the pipeline hasn't finished,
// whatever it already says.
export function stillGoing(
  counts: Pick<CheckCounts, 'running' | 'waiting'> | undefined,
): boolean {
  return !!counts && counts.running + counts.waiting > 0;
}

// Whether a pass was only skipped checks: the pill's state is the passed one
// and the one segment it draws is the skipped one.
export function onlySkipped(cls: string, segments: CheckSegment[]): boolean {
  return (
    cls === 'success' && segments.length === 1 && segments[0].kind === 'skipped'
  );
}

// The counts to draw, in order, with a zero never drawn. Nothing at all for no
// counts, which leaves the plain pill.
//
// Skipped is a subset of passed on the wire (the server keeps passed whole, so
// it still counts every check that needs nothing more), but the pill draws the
// two apart: passed is the checks that passed and were not skipped, skipped
// the ones that were. Drawn whole beside skipped, passed would count a skipped
// check twice and the segments would add up to more than the checks listed.
// When every passed check was skipped the passed segment is empty and the pill
// reads as skipped alone.
export function checkSegments(counts: CheckCounts | undefined): CheckSegment[] {
  if (!counts) return [];
  // Skipped is part of passed, so it can never exceed it; a larger figure is
  // a mistake upstream and is held to passed rather than drawn as a contradiction.
  const raw = counts.skipped ?? 0;
  const skipped = Number.isInteger(raw)
    ? Math.max(0, Math.min(raw, counts.passed))
    : 0;

  // Unreported is part of waiting, drawn apart from it the same way.
  const unreported = counts.unreported ?? 0;

  return CHECK_KINDS.flatMap((kind) => {
    const n =
      kind === 'skipped'
        ? skipped
        : kind === 'passed'
          ? counts.passed - skipped
          : kind === 'waiting'
            ? counts.waiting - unreported
            : counts[kind];

    return n !== undefined && Number.isInteger(n) && n > 0 ? [{ kind, n }] : [];
  });
}
