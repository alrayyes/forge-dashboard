// The CI pill every board draws: the pull request and bot rows, the issue
// pills and the Main branches page. The model holds every decision (the word,
// the classes, the counts and the spoken name); CiPill.svelte draws it, so a
// pill cannot be worded or classed differently on one page.
//
// The pill is one fixed-width capsule: a word, a fill that grows as checks
// finish, and one count beside it while a run is going. The count is not
// final: a forge can list more checks mid-run, and one that could not be read
// in full says so (`incomplete`), so a total is shown only as "12 of 44 checks
// done" and never as a percentage.

import {
  type CheckCounts,
  type CheckKind,
  checkSegments,
  onlySkipped,
  stillGoing,
} from '../check-counts';
import type { Retyped } from '../data/api.js';
export type CiPillInput = {
  // The status class the colours hang on: success, failure, pending, ...
  cls: string;
  // The pipeline dialog's glyph for the state, drawn beside the word.
  glyph: string;
  word: string;
  awaiting?: boolean;
  // The server's fact that the forge hasn't listed every check yet, so the
  // total is not final: the pill draws no fill and no count, and says so.
  incomplete?: boolean;
  // The server's fact that a finished check has moved what the counts, the word
  // and the merge state were read from, and the pull request is being read
  // again. The pill keeps all of it and says so; it never says which way.
  rechecking?: boolean;
  counts?: CheckCounts;
  // False for a state that has its own word and no counts (held, a branch's
  // cancelled).
  segmented?: boolean;
  // True only for a forge that tells a queued check from a running one. The
  // others say pending for both, so their pill says Running, never Queued.
  reportsQueued?: boolean;
};

/** One state of the counts drawn by the pill: a glyph and a number. */
type CiTallyRow = {
  kind: 'failed' | 'running' | 'waiting' | 'passed' | 'skipped';
  glyph: string;
  n: number;
};

/** The counts beside the pill (CiTally.svelte), and their one label. */
export type CiTally = { rows: CiTallyRow[]; label: string };

export type CiPillModel = {
  classes: string;
  glyph: string;
  // The word the pill shows.
  word: string;
  // How much of the pill is filled, 0 to 1; undefined draws no fill.
  fill?: number;
  // The visible count while a run is going ("12/44"), empty otherwise. The
  // element that shows it stays drawn, so the pill never changes width.
  count: string;
  // What a screen reader hears after the word ("12 of 44 checks done").
  detail: string;
  // Whether the pill carries the quiet "rechecking" cue.
  rechecking: boolean;
  // The hidden line after the word: the detail and the rechecking note.
  hidden: string;
  // The accessible name, without the "Open pipeline" a button adds.
  name: string;
  // The counts per state; undefined with none to show.
  tally?: CiTally;
};

const COUNTING_NOTE = 'The list of checks is not complete yet.';
const RECHECKING_NOTE = 'The checks are being read again.';

/**
 * The one reader of the server's `rechecking` flag: true is rechecking,
 * anything else says nothing. A missing flag is not false, and neither is a
 * claim about the checks, so no caller words it as passing or failing.
 */
export function isRechecking(
  item: Retyped<'PullRequest', { rechecking?: unknown }> &
    Retyped<'MainBranch', { rechecking?: unknown }>,
): boolean {
  return item.rechecking === true;
}

const whole = (n: number | undefined): n is number =>
  n !== undefined && Number.isInteger(n) && n >= 0;

/**
 * How far a run is: (ran + failed) over (ran + running + waiting + failed).
 * A skipped check never runs, so it is in neither; held, cancelled, unknown
 * and not-started checks are outside it too. Undefined with no checks to
 * count.
 */
export function ciFill(
  counts: CheckCounts | undefined,
): { done: number; total: number; fraction: number } | undefined {
  if (!counts) return undefined;
  const { passed, running, waiting, failed } = counts;
  if (![passed, running, waiting, failed].every(whole)) return undefined;
  const { ran } = splitPassed(counts);
  const total = ran + running + waiting + failed;
  if (total === 0) return undefined;
  const done = ran + failed;

  return { done, total, fraction: done / total };
}

const checks = (n: number) => `${n} ${n === 1 ? 'check' : 'checks'}`;

// Whether a pipeline only waits for a runner. A check already passed doesn't
// change that (#9047); a failed one keeps the run's own word.
export function isQueuedRun(
  reportsQueued: boolean | undefined,
  counts: CheckCounts,
): boolean {
  const { running, waiting, failed } = counts;

  return reportsQueued === true && running === 0 && waiting > 0 && failed === 0;
}

// Whether a check has run to a pass, which turns the ring round a queued glyph
// (#9047). A skipped one never ran.
export function hasFinished(counts: CheckCounts | undefined): boolean {
  return !!counts && splitPassed(counts).ran > 0;
}

// Skipped is inside passed on the wire, but a skipped check neither passed nor
// ran, so nothing here says it did.
function splitPassed(counts: CheckCounts): { ran: number; skipped: number } {
  const skipped =
    checkSegments(counts).find((s) => s.kind === 'skipped')?.n ?? 0;

  return { ran: counts.passed - skipped, skipped };
}

const alsoSkipped = (n: number) => (n > 0 ? `, ${n} skipped` : '');

type Shape = Pick<
  CiPillModel,
  'word' | 'glyph' | 'fill' | 'count' | 'detail'
> & {
  queued: boolean;
};

// Cancelled with a count says how far the run got; without one it is the word.
function cancelledDetail(input: CiPillInput): string {
  const n = input.counts?.cancelled;
  if (!input.counts || !whole(n) || n <= 0 || input.segmented === false) {
    return '';
  }

  const { ran, skipped } = splitPassed(input.counts);

  return `${ran} passed${alsoSkipped(skipped)}, ${n} cancelled`;
}

// The counts outside the fill, said after it so a screen reader still hears
// them: checks nobody can read, stopped ones and ones held for approval.
function aside(counts: CheckCounts): string {
  const said: [number | undefined, string][] = [
    [counts.unknown, 'unknown'],
    [counts.cancelled, 'cancelled'],
    [counts.held, 'held'],
  ];

  return said
    .filter(([n]) => whole(n) && n > 0)
    .map(([n, word]) => `, ${n} ${word}`)
    .join('');
}

// The input's own word and glyph, with nothing said or drawn beside them.
function plainShape(input: CiPillInput): Shape {
  return {
    word: input.word,
    glyph: input.glyph,
    fill: undefined,
    count: '',
    detail: '',
    queued: false,
  };
}

function cancelledShape(input: CiPillInput): Shape {
  return { ...plainShape(input), detail: cancelledDetail(input) };
}

function asideAlone(input: CiPillInput): string {
  return input.counts ? aside(input.counts).slice(2) : '';
}

function unknownShape(input: CiPillInput): Shape {
  return { ...plainShape(input), detail: asideAlone(input) };
}

// The list is not final, so there is no fill and no count. A failure with
// checks still going is still Failing, with its turning glyph, as it is when the
// list is complete.
function incompleteShape(input: CiPillInput): Shape {
  const said = asideAlone(input);
  const going = input.cls === 'failure' && stillGoing(input.counts);

  return {
    ...plainShape(input),
    word: going ? 'Failing' : input.word,
    glyph: going ? 'failing' : input.glyph,
    detail: said ? `${COUNTING_NOTE} ${said}.` : COUNTING_NOTE,
  };
}

// A pass of skipped checks alone has nothing to fill, so it is said first.
function skippedShape(input: CiPillInput): Shape | undefined {
  const { cls, segmented, counts } = input;
  if (cls !== 'success' || segmented === false || !counts) return undefined;
  if (!onlySkipped('success', checkSegments(counts))) return undefined;
  const detail = `${checks(counts.passed)} skipped`;

  return { ...plainShape(input), word: 'Skipped', detail };
}

type Filled = NonNullable<ReturnType<typeof ciFill>>;

function passedShape(input: CiPillInput, counts: CheckCounts): Shape {
  const { ran, skipped } = splitPassed(counts);
  const detail = `${checks(ran)} passed${alsoSkipped(skipped)}${aside(counts)}`;

  return { ...plainShape(input), fill: 1, detail };
}

const doneOf = (fill: Filled) => `${fill.done} of ${fill.total} checks done`;

function failedShape(
  input: CiPillInput,
  counts: CheckCounts,
  fill: Filled,
): Shape {
  const { failed } = counts;
  if (!stillGoing(counts)) {
    const summary = `${failed} of ${checks(fill.total)} failed`;
    const { skipped } = splitPassed(counts);
    const detail = `${summary}${alsoSkipped(skipped)}${aside(counts)}`;

    return { ...plainShape(input), fill: 1, detail };
  }
  const summary = `${doneOf(fill)}, ${failed} failed`;

  return {
    ...plainShape(input),
    word: 'Failing',
    fill: fill.fraction,
    count: `${fill.done}/${fill.total}`,
    detail: `${summary}${aside(counts)}`,
    glyph: 'failing',
  };
}

const queuedGlyph = (counts: CheckCounts) =>
  hasFinished(counts) ? 'queued_started' : 'queued';

function pendingShape(
  input: CiPillInput,
  counts: CheckCounts,
  fill: Filled,
): Shape {
  const { running, waiting } = counts;
  const queued = isQueuedRun(input.reportsQueued, counts);
  const done = doneOf(fill);

  return {
    ...plainShape(input),
    word: queued ? 'Queued' : input.word,
    glyph: queued ? queuedGlyph(counts) : input.glyph,
    fill: fill.fraction,
    count: running + waiting > 0 ? `${fill.done}/${fill.total}` : '',
    detail: `${done}${aside(counts)}`,
    queued,
  };
}

// The states that have a fill: a pass, a failure and a run still going.
function filledShape(input: CiPillInput): Shape {
  const { cls, counts, segmented } = input;
  const known = ['pending', 'failure', 'success'].includes(cls);
  const fill = known && segmented !== false ? ciFill(counts) : undefined;
  if (!fill || !counts) return plainShape(input);
  if (cls === 'success') return passedShape(input, counts);
  if (cls === 'failure') return failedShape(input, counts, fill);

  return pendingShape(input, counts, fill);
}

// The order is the precedence: the first state that applies words the pill.
function shape(input: CiPillInput, awaiting: boolean): Shape {
  if (awaiting) {
    return { ...plainShape(input), word: 'Approval', detail: input.word };
  }
  if (input.cls === 'cancelled') return cancelledShape(input);
  if (input.cls === 'unknown') return unknownShape(input);
  if (input.incomplete === true) return incompleteShape(input);

  return skippedShape(input) ?? filledShape(input);
}

// The counts are read worst first, then what is done.
const TALLY_ORDER: Omit<CiTallyRow, 'n'>[] = [
  { kind: 'failed', glyph: 'failure' },
  { kind: 'running', glyph: 'running' },
  { kind: 'waiting', glyph: 'queued' },
  { kind: 'passed', glyph: 'success' },
  { kind: 'skipped', glyph: 'skipped' },
];

function tallyOf(input: CiPillInput): CiTally | undefined {
  if (input.segmented === false) return undefined;
  const segments = checkSegments(input.counts);
  const count = (kind: CheckKind) =>
    segments.find((s) => s.kind === kind)?.n ?? 0;
  const rows = TALLY_ORDER.map((row) => ({
    ...row,
    // The page's fold draws the unreported apart; here they are waiting.
    n: count(row.kind) + (row.kind === 'waiting' ? count('unreported') : 0),
  })).filter((row) => row.n > 0);
  if (rows.length === 0) return undefined;

  return {
    rows,
    label: `Checks: ${rows.map((r) => `${r.n} ${r.kind}`).join(', ')}`,
  };
}

export function ciPillModel(input: CiPillInput): CiPillModel {
  const awaiting = input.awaiting === true;
  const s = shape(input, awaiting);
  const rechecking = input.rechecking === true;
  const skipped = s.word === 'Skipped' ? ' all-skipped' : '';
  const classes = `ci-pill ${input.cls}${awaiting ? ' awaiting' : ''}${s.queued ? ' queued' : ''}${skipped}${s.fill === undefined ? '' : ' filled'}${rechecking ? ' rechecking' : ''}`;
  const parts = [s.word, s.detail, rechecking ? RECHECKING_NOTE : ''].filter(
    Boolean,
  );
  // Each part but the last is a sentence of its own.
  const name = parts
    .map((part, i) =>
      i < parts.length - 1 && !part.endsWith('.') ? `${part}.` : part,
    )
    .join(' ');

  return {
    classes,
    glyph: s.glyph,
    word: s.word,
    fill: s.fill,
    count: s.count,
    detail: s.detail,
    rechecking,
    hidden: parts.slice(1).join(' '),
    name,
    tally: tallyOf(input),
  };
}

/** One pill as a board draws it: what ItemPill is handed for a linked badge. */
export type CiPillDraw = {
  model: CiPillModel;
  // The words that mark an earlier answer while the forge can't be asked, empty
  // when the forge answered. Read once by the caller.
  earlier?: string;
};
