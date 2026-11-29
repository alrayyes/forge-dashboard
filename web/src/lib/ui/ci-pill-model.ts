// The CI pill every board draws: the pull request and bot rows, the issue
// pills and the Main branches page. The model holds every decision (the word,
// the classes, the counts and the spoken name); CiPill.svelte draws it, so a
// pill cannot be worded or classed differently on one page.
//
// The spoken word for queued checks stays "waiting". The pipeline dialog says
// "Queued" for one check, but the pill's count joins queued and pending checks,
// and GitHub itself keeps "waiting" (held for an environment) apart from
// "queued" in its status values:
// https://docs.github.com/en/rest/checks/runs#create-a-check-run
// Naming the whole count after one of the states it holds would misname the
// other.

import {
  type CheckCounts,
  type CheckSegment,
  checkSegments,
  onlySkipped,
  pillName,
  pillWord,
  segmentTip,
} from '../check-counts';

export type CiPillInput = {
  // The status class the colours hang on: success, failure, pending, ...
  cls: string;
  // The pipeline dialog's glyph for the state, drawn when there are no counts.
  glyph: string;
  word: string;
  awaiting?: boolean;
  // The server's fact that the forge hasn't listed every check yet, so the
  // counts are some of them. The pill says it is counting and keeps the counts.
  incomplete?: boolean;
  counts?: CheckCounts;
  // False for a state that has its own word and no counts (held, a branch's
  // cancelled). A pull request's cancelled pill is the exception: it words the
  // passed and cancelled counts after the state (#3395).
  segmented?: boolean;
};

export type CiPillModel = {
  classes: string;
  glyph: string;
  word: string;
  segments: CheckSegment[];
  // What each segment says when pointed at, in the segments' order (#4422).
  tips: string[];
  // A failed pill whose pipeline has checks running or queued: the failure
  // stands, but the run can still change, so the pill says it is not over.
  live: boolean;
  // A Cancelled pill's counts (#3395): the checks that passed before the stop
  // and the ones it cancelled. They are drawn as segments (#4323) and said in
  // words by the name.
  cancelled?: { passed: number; cancelled: number };
  // The accessible name, without the "Open pipeline" a button adds.
  name: string;
};

// Whether the pill is a Cancelled one that says how far the run got. Needs the
// server's cancelled count; without it the pill is the word alone.
function cancelledCounts(
  input: CiPillInput,
  awaiting: boolean,
): CiPillModel['cancelled'] {
  const n = input.counts?.cancelled;
  if (input.cls !== 'cancelled' || input.segmented === false || awaiting) {
    return undefined;
  }
  if (!input.counts || n === undefined || !Number.isInteger(n) || n <= 0) {
    return undefined;
  }

  return { passed: Math.max(0, input.counts.passed), cancelled: n };
}

function cancelledSegments({
  passed,
  cancelled,
}: NonNullable<CiPillModel['cancelled']>): CheckSegment[] {
  return [
    ...(passed > 0 ? [{ kind: 'passed' as const, n: passed }] : []),
    { kind: 'cancelled' as const, n: cancelled },
  ];
}

// "13 checks", or "1 check".
function cancelledTotal({
  passed,
  cancelled,
}: NonNullable<CiPillModel['cancelled']>): string {
  const total = passed + cancelled;

  return `${total} ${total === 1 ? 'check' : 'checks'}`;
}

export const COUNTING = 'Counting checks…';
export const COUNTING_NOTE = 'The list of checks is not complete yet.';

export function ciPillModel(input: CiPillInput): CiPillModel {
  const awaiting = input.awaiting === true;
  const counting =
    input.incomplete === true && !awaiting && input.cls !== 'cancelled';
  const cancelled = cancelledCounts(input, awaiting);
  // A Cancelled pill with counts draws the same parts a failed or passed one
  // does (#4323): a passed part, when any passed, and a cancelled part.
  const segments = cancelled
    ? cancelledSegments(cancelled)
    : input.segmented === false || awaiting || input.cls === 'cancelled'
      ? []
      : checkSegments(input.counts);
  const word = counting ? COUNTING : pillWord(input.cls, input.word, segments);
  const segmented = segments.length > 0;
  const live =
    input.cls === 'failure' &&
    segments.some((s) => s.kind === 'running' || s.kind === 'waiting');
  const held = awaiting ? ' awaiting' : '';
  // A fully skipped pass keeps its state class but must not read as a pass.
  const quiet = onlySkipped(input.cls, segments) ? ' all-skipped' : '';
  const classes = `ci-pill ${input.cls}${held}${quiet}${segmented ? ' segmented' : ''}${counting ? ' counting' : ''}`;

  const base = cancelled
    ? // The visible word and counts first, as the neighbours' names lead
      // (WCAG 2.5.3), then how many checks the run held.
      `${pillName(word, segments)} out of ${cancelledTotal(cancelled)}.`
    : segmented
      ? `${pillName(word, segments)}${live ? ', still running' : ''}`
      : word;
  // The name holds the visible words (WCAG 2.5.3) and says what the ellipsis
  // only hints at.
  const name = counting
    ? `${base}${base.endsWith('…') ? '' : '.'} ${COUNTING_NOTE}`
    : base;

  return {
    classes,
    glyph: input.glyph,
    word,
    segments,
    tips: segments.map(segmentTip),
    live,
    cancelled,
    name,
  };
}

/** One pill as a board draws it: what ItemPill is handed for a linked badge. */
export type CiPillDraw = {
  model: CiPillModel;
  // The words that mark an earlier answer while the forge can't be asked, empty
  // when the forge answered. Read once by the caller.
  earlier?: string;
};
