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
} from '../check-counts';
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

/** One line of the popover: a glyph, the number and the state, in words. */
type CiTipRow = {
  kind: CheckKind;
  glyph: string;
  n: number;
  text: string;
};

/** What the popover under a pill says. It only repeats the name's facts. */
type CiTip = { summary: string; rows: CiTipRow[] };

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
  // A failed pill whose pipeline has checks running or queued: the failure
  // stands, but the run can still change, so the pill says Failing.
  live: boolean;
  // Whether the pill carries the quiet "rechecking" cue.
  rechecking: boolean;
  // The hidden line after the word: the detail and the rechecking note.
  hidden: string;
  // The accessible name, without the "Open pipeline" a button adds.
  name: string;
  // The popover's text; undefined when it would only repeat the pill.
  tip?: CiTip;
};

const COUNTING_NOTE = 'The list of checks is not complete yet.';
const RECHECKING_NOTE = 'The checks are being read again.';

/**
 * The one reader of the server's `rechecking` flag: true is rechecking,
 * anything else says nothing. A missing flag is not false, and neither is a
 * claim about the checks, so no caller words it as passing or failing.
 */
export function isRechecking(item: { rechecking?: unknown }): boolean {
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

// Skipped is inside passed on the wire, but a skipped check neither passed nor
// ran, so nothing here says it did.
// Whether a pipeline only waits for a runner. Once a check has passed or
// failed the run is under way, so the gap between one job and the next still
// reads Running.
export function isQueuedRun(
  reportsQueued: boolean | undefined,
  counts: CheckCounts,
): boolean {
  const { running, waiting, failed } = counts;

  return (
    reportsQueued === true &&
    running === 0 &&
    waiting > 0 &&
    splitPassed(counts).ran + failed === 0
  );
}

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
  live: boolean;
  queued: boolean;
  // The detail without the counts said after it: the popover's first line.
  summary: string;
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
    summary: '',
    live: false,
    queued: false,
  };
}

function cancelledShape(input: CiPillInput): Shape {
  const detail = cancelledDetail(input);

  return { ...plainShape(input), detail, summary: detail };
}

function asideAlone(input: CiPillInput): string {
  return input.counts ? aside(input.counts).slice(2) : '';
}

function unknownShape(input: CiPillInput): Shape {
  const said = asideAlone(input);

  return { ...plainShape(input), detail: said, summary: said };
}

// The list is not final, so there is no fill and no count. A failure with
// checks still going is still Failing, with its live marker, as it is when the
// list is complete.
function incompleteShape(input: CiPillInput): Shape {
  const said = asideAlone(input);
  const going =
    input.cls === 'failure' &&
    !!input.counts &&
    input.counts.running + input.counts.waiting > 0;

  return {
    ...plainShape(input),
    word: going ? 'Failing' : input.word,
    live: going,
    detail: said ? `${COUNTING_NOTE} ${said}.` : COUNTING_NOTE,
    summary: COUNTING_NOTE,
  };
}

// A pass of skipped checks alone has nothing to fill, so it is said first.
function skippedShape(input: CiPillInput): Shape | undefined {
  const { cls, segmented, counts } = input;
  if (cls !== 'success' || segmented === false || !counts) return undefined;
  if (!onlySkipped('success', checkSegments(counts))) return undefined;
  const detail = `${checks(counts.passed)} skipped`;

  return { ...plainShape(input), word: 'Skipped', detail, summary: detail };
}

type Filled = NonNullable<ReturnType<typeof ciFill>>;

function passedShape(input: CiPillInput, counts: CheckCounts): Shape {
  const { ran, skipped } = splitPassed(counts);
  const summary = `${checks(ran)} passed`;
  const detail = `${summary}${alsoSkipped(skipped)}${aside(counts)}`;

  return { ...plainShape(input), fill: 1, detail, summary };
}

const doneOf = (fill: Filled) => `${fill.done} of ${fill.total} checks done`;

function failedShape(
  input: CiPillInput,
  counts: CheckCounts,
  fill: Filled,
): Shape {
  const { running, waiting, failed } = counts;
  if (running + waiting === 0) {
    const summary = `${failed} of ${checks(fill.total)} failed`;
    const { skipped } = splitPassed(counts);
    const detail = `${summary}${alsoSkipped(skipped)}${aside(counts)}`;

    return { ...plainShape(input), fill: 1, detail, summary };
  }
  const summary = `${doneOf(fill)}, ${failed} failed`;

  return {
    ...plainShape(input),
    word: 'Failing',
    fill: fill.fraction,
    count: `${fill.done}/${fill.total}`,
    detail: `${summary}${aside(counts)}`,
    summary,
    live: true,
  };
}

function pendingShape(
  input: CiPillInput,
  counts: CheckCounts,
  fill: Filled,
): Shape {
  const { running, waiting, failed } = counts;
  const queued = isQueuedRun(input.reportsQueued, counts);
  const done = doneOf(fill);

  return {
    ...plainShape(input),
    word: queued ? 'Queued' : input.word,
    glyph: queued ? 'queued' : input.glyph,
    fill: fill.fraction,
    count: running + waiting > 0 ? `${fill.done}/${fill.total}` : '',
    detail: `${done}${aside(counts)}`,
    summary: done,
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

// The popover lists the states worst first and skipped last. Each is a check
// kind with the glyph the pipeline dialog draws it with and the word it says.
const TIP_ORDER: { kind: CheckKind; glyph: string; word: string }[] = [
  { kind: 'failed', glyph: 'failure', word: 'failed' },
  { kind: 'running', glyph: 'running', word: 'running' },
  { kind: 'waiting', glyph: 'queued', word: 'queued' },
  { kind: 'unreported', glyph: 'not_reported', word: 'not reported' },
  { kind: 'notStarted', glyph: 'not_started', word: 'not started' },
  { kind: 'held', glyph: 'awaiting_approval', word: 'held' },
  { kind: 'unknown', glyph: 'unknown', word: 'unknown' },
  { kind: 'cancelled', glyph: 'cancelled', word: 'cancelled' },
  { kind: 'passed', glyph: 'success', word: 'passed' },
  { kind: 'skipped', glyph: 'skipped', word: 'skipped' },
];

// A forge that cannot tell queued from running has only waiting checks.
function tipOf(input: CiPillInput, summary: string): CiTip | undefined {
  if (!summary || input.segmented === false) {
    return undefined;
  }
  const segments = checkSegments(input.counts);
  const rows = TIP_ORDER.flatMap(({ kind, glyph, word }) => {
    const n = segments.find((s) => s.kind === kind)?.n;
    if (n === undefined) return [];
    const said =
      kind === 'waiting' && input.reportsQueued !== true ? 'waiting' : word;

    return [{ kind, glyph, n, text: `${checks(n)} ${said}` }];
  });
  // One line that says what the summary says adds nothing to the pill.
  if (rows.length === 0 || (rows.length === 1 && rows[0].text === summary)) {
    return undefined;
  }

  return { summary, rows };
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
    live: s.live,
    rechecking,
    hidden: parts.slice(1).join(' '),
    name,
    tip: tipOf(input, s.summary),
  };
}

/** One pill as a board draws it: what ItemPill is handed for a linked badge. */
export type CiPillDraw = {
  model: CiPillModel;
  // The words that mark an earlier answer while the forge can't be asked, empty
  // when the forge answered. Read once by the caller.
  earlier?: string;
};
