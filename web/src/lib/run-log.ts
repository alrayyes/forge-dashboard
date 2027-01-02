// Reading a check's output for the pipeline dialog, and copying it. No DOM here:
// the dialog says how to select text and which fetch to use.

import {
  type RetryOpts,
  retryRestartRead,
} from '#lib/features/forge-health/index.js';
import type { Query, Unchecked } from './data/api.js';
import { type Check, checkState } from './data/pipeline-checks';

// The kilobytes the server keeps of a long log. GET /api/v1/checks/log cuts
// the start of a log past this.
const KEPT_KB = 256;

// How long a read for Copy log may take, answer and body, before it counts as
// failed. Without a bound a stalled read would leave a copy waiting for good.
// Show output sets none: it shows its own loading state and can be closed.
export const COPY_LOG_TIMEOUT_MS = 30_000;

// How long a log read for Copy log is reused before it is read again. The
// server waits a while after a job finishes because a read just then can miss
// lines the runner hasn't flushed; a press in that window mustn't pin a short
// log for the life of the row.
export const COPIED_LOG_KEPT_MS = 60_000;

export type LogResult =
  | { ok: true; text: string; truncated: boolean }
  | {
      ok: false;
      message: string;
      signedOut?: boolean;
      // Which failures the panel follows with a link to the job: a refused
      // token and a missing log. Anything else gets the message alone.
      kind: 'forbidden' | 'missing' | 'other';
    };

// The repository a dialog's checks belong to: where a job's log is read from.
export type RepoRef = { forge: string; fullName: string };

type LogParam = keyof Query<'/api/v1/checks/log'>;

// The log endpoint for one job of repo. Null when no repository is named. A
// finished job names its attempt and finish time, which is what lets the server
// keep its log and read a rerun afresh; a job with no finish time sends neither,
// so the server never keeps a log that is still growing.
export function logUrl(
  repo: RepoRef | undefined,
  jobId: number,
  run?: Pick<Check, 'jobAttempt' | 'runAttempt' | 'completedAt'>,
): string | null {
  if (!repo?.forge || !repo.fullName) return null;
  const { forge, fullName } = repo;
  const params = new URLSearchParams({
    forge,
    fullName,
    jobId: String(jobId),
  } satisfies Query<'/api/v1/checks/log'>);
  if (run?.completedAt) {
    // Forgejo numbers the job's own attempt; a job rerun alone leaves the run's.
    const attempt = run.jobAttempt ?? run.runAttempt;
    if (attempt) params.set('attempt' satisfies LogParam, String(attempt));
    params.set('finishedAt' satisfies LogParam, run.completedAt);
  }

  return `/api/v1/checks/log?${params}`;
}

// What the dialog says above a log the server cut. The link to the job sits
// beside it, so the sentence names no forge.
export function notePlaces(): string {
  return `Showing the last ${KEPT_KB} KB of this output.`;
}

// The failure a read's status earns. `missing` words a 404, which each read
// means differently.
export function failedRead(
  status: number,
  forgeName: string,
  missing: string,
): Extract<LogResult, { ok: false }> {
  switch (status) {
    case 403:
      return {
        ok: false,
        kind: 'forbidden',
        message: `The ${forgeName} credential can't read this output.`,
      };
    case 404:
      return { ok: false, kind: 'missing', message: missing };
    case 429:
      return {
        ok: false,
        kind: 'other',
        message: `${forgeName} is limiting requests right now. Wait a moment and try again.`,
      };
    default:
      return {
        ok: false,
        kind: 'other',
        message: `Couldn't load the output: ${forgeName} didn't answer (${status}).`,
      };
  }
}

// Reads one job's output. A refusal is a sentence a person can use, never the
// forge's own words or an exception. A read has no time limit unless
// `timeoutMs` is given.
export async function loadRunLog(
  url: string,
  forgeName: string,
  fetchImpl: typeof fetch = fetch,
  timeoutMs?: number,
  restart?: RetryOpts,
): Promise<LogResult> {
  const signal =
    timeoutMs === undefined ? undefined : AbortSignal.timeout(timeoutMs);
  try {
    // A panel that shows the log retries a read that fails like a restart,
    // quietly (#7471). A copy passes nothing and reads once.
    const read = restart
      ? (u: string, init?: RequestInit) =>
          retryRestartRead(() => fetchImpl(u, init), restart)
      : fetchImpl;

    return await readRunLog(url, forgeName, read as typeof fetch, signal);
  } catch (err) {
    const why =
      err instanceof Error && err.name === 'TimeoutError'
        ? 'the forge took too long to answer'
        : err instanceof Error
          ? err.message
          : String(err);

    return {
      ok: false,
      kind: 'other',
      message: `Couldn't load the output (${why}).`,
    };
  }
}

async function readRunLog(
  url: string,
  forgeName: string,
  fetchImpl: typeof fetch,
  signal: AbortSignal | undefined,
): Promise<LogResult> {
  const res = await fetchImpl(url, {
    headers: { Accept: 'application/json' },
    signal,
  });
  if (res.status === 401) {
    return {
      ok: false,
      signedOut: true,
      kind: 'other',
      message: 'Your session ended. Sign in again.',
    };
  }
  if (res.ok) {
    const body: Unchecked<'CheckLog'> | null = await res.json().catch((err) => {
      // A body cut off by the timeout is a stalled read, not a bad answer.
      if (signal?.aborted) throw err;

      return null;
    });
    if (typeof body?.text === 'string') {
      return { ok: true, text: body.text, truncated: body.truncated === true };
    }

    return {
      ok: false,
      kind: 'other',
      message: "Couldn't read the answer for this output.",
    };
  }
  return failedRead(
    res.status,
    forgeName,
    `${forgeName} has no output for this check. It may have expired.`,
  );
}

export type CopyDeps = {
  clipboard?: { writeText(text: string): Promise<void> };
  // Copies what is selected on the page; true when the browser did it. The
  // caller selects the text first, so a refusal leaves it ready to copy by hand.
  select(): boolean;
};

// Copies the whole output. The async clipboard needs a secure context and a
// permission; where it is missing or refuses, the selection copy is tried, and
// failing that the text is left selected for the person to copy.
export async function copyLog(
  text: string,
  deps: CopyDeps,
): Promise<'copied' | 'selected'> {
  if (deps.clipboard) {
    try {
      await deps.clipboard.writeText(text);

      return 'copied';
    } catch {
      // fall through to the selection copy
    }
  }

  return deps.select() ? 'copied' : 'selected';
}

// Where a check's full log is read from, and why there is no address when
// there is none: no job to read, or a dialog that names no repository.
export function logSource(
  repo: RepoRef | undefined,
  jobId: number | undefined,
): { url: string | null; why?: string } {
  if (!jobId) return { url: null };
  const url = logUrl(repo, jobId);

  return url
    ? { url }
    : {
        url: null,
        why: "Couldn't tell which repository this check belongs to.",
      };
}

// Whether a check has a log worth a Copy log button: a failure or timeout
// (a cancelled run is not a failure to debug) that carries an excerpt, or that
// has a job whose log the repository can name. No
// repository gives no log address, so a job alone isn't enough.
export function canCopyLog(
  check: Pick<Check, 'status' | 'conclusion' | 'excerpt' | 'jobId'>,
  repo: RepoRef | undefined,
): boolean {
  const state = checkState(check);
  if (state !== 'failure' && state !== 'timed_out') return false;
  if (check.excerpt) return true;

  return !!check.jobId && !!logUrl(repo, check.jobId);
}

// What a check offers beside its name: nothing, the forge's own page, the
// output panel, or a plain link. A queued job has no log yet, so only the
// forge's page. So does a running job on a forge that serves no running log (GitHub), whose log GitHub serves only
// once the job finishes. A skipped job never ran; a job with no page has
// nowhere to go. A held workflow's own page is where the forge's approve
// button is. Only a job with an id, a page and a repository can open the
// output panel.
export type CheckControl = 'none' | 'open-on-forge' | 'output' | 'link';

// The accessible name of a check link that opens the forge in a new tab. It
// starts with the visible text so the name still holds the words on screen
// (WCAG 2.5.3).
export function checkLinkLabel(text: string, check: string): string {
  return `${text} (opens in a new tab): ${check}`;
}

// The output toggle's visible words. Closed beside a failure excerpt the row
// already shows, a press opens more than is on screen, so it says "Full output"
// instead of reading as a toggle for text that is already there (#4236). Short
// enough to keep the row's one line at 390px, where "Show full output" wraps.
export function outputToggleLabel(
  shown: boolean,
  excerptVisible: boolean,
): string {
  if (shown) return 'Hide output';
  return excerptVisible ? 'Full output' : 'Show output';
}

// The toggle's accessible name, before the job. It spells out what the press
// does and still contains the visible words (WCAG 2.5.3).
export function outputToggleName(
  shown: boolean,
  excerptVisible: boolean,
): string {
  return !shown && excerptVisible
    ? 'Show full output'
    : outputToggleLabel(shown, excerptVisible);
}

// Whether a check's log can be read now, from what the server sent. The one
// place that reads the token: a token this page doesn't recognise, or none, is
// unknown, which is never worded as "no log" (#5236, #5762).
export function logAvailabilityOf(
  check: Pick<Check, 'logAvailable'>,
): 'available' | 'unavailable' | 'unknown' {
  const token: unknown = check.logAvailable;
  if (token === 'available') return 'available';
  if (token === 'unavailable') return 'unavailable';

  return 'unknown';
}

// Whether a running job's output can't be read yet: only when the server says
// so. A log it doesn't know about reads like an available one.
function runningWithoutLog(
  state: string,
  check: Pick<Check, 'logAvailable'>,
): boolean {
  return state === 'running' && logAvailabilityOf(check) === 'unavailable';
}

export function checkControl(
  check: Pick<Check, 'status' | 'conclusion' | 'jobId' | 'logAvailable'> & {
    url?: string;
  },
  repo: RepoRef | undefined,
): CheckControl {
  if (!check.url) return 'none';
  const state = checkState(check);
  if (state === 'queued') return 'open-on-forge';
  if (state === 'skipped') return 'none';
  if (runningWithoutLog(state, check)) return 'open-on-forge';
  if (state !== 'awaiting_approval' && check.jobId && repo) {
    return 'output';
  }

  return 'link';
}

// The muted line a row carries when it has no output or no page to open, so
// the gap doesn't read as a broken dialog. The first rule that matches wins.
// A skipped check says nothing: its status chip already does.
export function checkHint(
  check: Pick<
    Check,
    | 'status'
    | 'conclusion'
    | 'jobId'
    | 'notReported'
    | 'waitingFor'
    | 'logAvailable'
  > & {
    url?: string;
    name?: string;
  },
): string | null {
  const state = checkState(check);
  if (state === 'not_reported') {
    return `Required check ${check.name ?? ''} hasn't reported.`;
  }
  if (check.conclusion === 'startup_failure') {
    return "The workflow didn't start, so it ran no jobs.";
  }
  if (state === 'skipped') return null;
  if (state === 'queued') {
    if (check.waitingFor === 'jobs') return 'Waiting on earlier jobs.';
    if (check.waitingFor === 'runner') return 'Queued for a runner.';

    return 'Not started yet.';
  }
  if (!check.url) return 'No page for this check.';
  if (runningWithoutLog(state, check)) {
    return 'Output is available when it finishes.';
  }

  return null;
}

// The words on the link a check offers beside its name. A running job that
// links out has no output to show until it finishes, and says that it is
// watched on the forge; a queued one has not started, and is only opened.
export function checkLinkText(
  control: CheckControl,
  state: string,
  forgeName: string,
): string {
  if (control === 'open-on-forge') {
    return `${state === 'running' ? 'Watch' : 'Open'} on ${forgeName}`;
  }

  return state === 'awaiting_approval'
    ? `Approve on ${forgeName}`
    : 'Open check page';
}

// What a failed check's Copy button puts on the clipboard: the whole log when
// the log endpoint answers, else the excerpt the list already carries. `kind`
// says which landed ("cut" is a whole log the server trimmed to its last
// KEPT_KB), and `why` says in words why only the excerpt did, when it is that.
export type Prepared = {
  text: string;
  kind: 'whole' | 'cut' | 'excerpt';
  why: string;
};

export async function logToCopy(
  url: string | null,
  excerpt: string,
  forgeName: string,
  fetchImpl: typeof fetch = fetch,
  noUrlWhy = 'This check has no job to read a full log from.',
): Promise<Prepared> {
  if (!url) return { text: excerpt, kind: 'excerpt', why: noUrlWhy };
  const got = await loadRunLog(url, forgeName, fetchImpl, COPY_LOG_TIMEOUT_MS);
  // A signed-out answer is not about the log: copy nothing, so the clipboard
  // keeps what it held, and say to sign in.
  if (!got.ok && got.signedOut) {
    return { text: '', kind: 'excerpt', why: got.message };
  }
  if (got.ok && got.text) {
    return { text: got.text, kind: got.truncated ? 'cut' : 'whole', why: '' };
  }
  if (got.ok) {
    return { text: excerpt, kind: 'excerpt', why: 'The job wrote no output.' };
  }

  return { text: excerpt, kind: 'excerpt', why: got.message };
}

// The sentence a copy earns, true to what is on the clipboard (or not).
export function copyStatus(
  outcome: CopyOutcome,
  prepared: Prepared,
  forgeName: string,
  // What was copied, for the sentences that name it.
  noun = 'log',
  // Whether there is a keyboard to press, which the caller reads off the page.
  keyboard = true,
): string {
  const only = prepared.kind === 'excerpt';
  const lost = only ? ` ${prepared.why}` : '';
  if (outcome === 'nothing') return `Nothing was copied.${lost}`;
  if (outcome === 'selected') {
    const press = keyboard
      ? 'press Ctrl+C (Cmd+C on a Mac) to copy it'
      : 'touch and hold it, then choose Copy';
    if (only) {
      return `Couldn't copy automatically. The excerpt is selected below: ${press}.${lost}`;
    }
    const cut =
      prepared.kind === 'cut'
        ? ` It is the last ${KEPT_KB} KB of the ${noun}, which is all the dashboard keeps. Open the job on ${forgeName} for the rest.`
        : '';

    return `Couldn't copy automatically. The ${noun} is selected below: ${press}.${cut}`;
  }
  if (only) return `Copied the excerpt only.${lost}`;
  if (prepared.kind === 'cut') {
    return `Copied the last ${KEPT_KB} KB of the ${noun}, which is all the dashboard keeps. Open the job on ${forgeName} for the rest.`;
  }

  return 'Copied';
}

// 'nothing' is a copy that had no text to put on the clipboard; it never
// touches the clipboard.
export type CopyOutcome = 'copied' | 'selected' | 'nothing';

export type PendingCopyDeps = {
  clipboard?: {
    writeText(text: string): Promise<void>;
    write?(items: unknown[]): Promise<void>;
  };
  // A clipboard item whose text is still being read, so the write starts inside
  // the click and the browser waits for the text (Safari drops a write that
  // comes after an awaited fetch).
  makeItem?: (text: Promise<string>) => unknown;
  // Copies `text` through the page selection; true when the browser did it.
  select(text: string): boolean;
};

// Copies what `pending` resolves to. The clipboard write is handed the promise
// first; where that is missing or refused, the same text is copied once known.
// That second try runs after the read, outside the click's user activation, so
// a browser that needs the activation may refuse it and leave the text selected.
export async function copyPending(
  pending: Promise<Prepared>,
  deps: PendingCopyDeps,
): Promise<{ outcome: CopyOutcome; prepared: Prepared }> {
  if (deps.clipboard?.write && deps.makeItem) {
    try {
      // An empty answer rejects the item, so the write fails and the clipboard
      // keeps what it held.
      const text = pending.then((p) => {
        if (!p.text) throw new Error('nothing to copy');

        return p.text;
      });
      // If makeItem or write throws before anything awaits `text`, its
      // rejection would go unhandled; the fallback below reads `pending` itself.
      text.catch(() => {});
      await deps.clipboard.write([deps.makeItem(text)]);

      return { outcome: 'copied', prepared: await pending };
    } catch {
      // fall through to the plain copy of the same text
    }
  }
  const prepared = await pending;
  if (!prepared.text) return { outcome: 'nothing', prepared };
  const outcome = await copyLog(prepared.text, {
    clipboard: deps.clipboard,
    select: () => deps.select(prepared.text),
  });

  return { outcome, prepared };
}

// How a line of output reads: plain text, a warning, an error, or the header
// of a step. The dialog gives each a cue that isn't colour (WCAG 1.4.1).
type LogLineKind = 'plain' | 'warning' | 'error' | 'step';

export type LogLine = {
  kind: LogLineKind;
  text: string;
  // The time of day of an ISO timestamp the line started with.
  time?: string;
  // The raw log lines this entry covers, 1-based. Set by groupJsonBlocks, so a
  // number in the view still names the forge's own line (#4685).
  from?: number;
  to?: number;
  // Set on an entry that holds a multi-line JSON value: its compact form.
  json?: string;
};

// biome-ignore lint/suspicious/noControlCharactersInRegex: matching ESC is the point
const ANSI = /\u001b\[([0-9;]*)m/g;
// biome-ignore lint/suspicious/noControlCharactersInRegex: matching ESC is the point
const ANSI_ANY = /\u001b\[[0-9;?]*[A-Za-z]/g;
const STAMP = /^\d{4}-\d{2}-\d{2}T(\d{2}:\d{2}:\d{2}(?:\.\d+)?)Z?\s?/;
const STEP = /^(?:##\[group\]|---\s|\+\+\+\s)/;
const ERROR_WORD = /^(?:##\[error\]|error:|fatal:|FAIL\b|ERROR\b)/i;
const WARNING_WORD = /^(?:##\[warning\]|warning:|WARN\b)/i;

// Splits output into lines with a level. Pure text in, text out: nothing is
// markup, and colour escapes are dropped so none show as boxes. A red or
// yellow colour code counts as an error or warning when the words don't say.
export function parseLogLines(text: string): LogLine[] {
  const raw = text.split(/\r?\n/);
  if (raw.length > 1 && raw[raw.length - 1] === '') raw.pop();

  return raw.map(parseLine);
}

// The level a line's colour codes give it: a red code is an error, a yellow
// one a warning unless a red one came, and none is plain.
function colourHint(full: string): LogLineKind {
  let hint: LogLineKind = 'plain';
  for (const m of full.matchAll(ANSI)) {
    const codes = (m[1] ?? '').split(';');
    if (codes.some((c) => c === '31' || c === '91')) hint = 'error';
    else if (hint === 'plain' && codes.some((c) => c === '33' || c === '93'))
      hint = 'warning';
  }
  return hint;
}

// What the words of a line say about it, which wins over its colour: the
// level and the text with its marker cut, or null when they say nothing.
function wordLevel(rest: string): Pick<LogLine, 'kind' | 'text'> | null {
  if (STEP.test(rest))
    return {
      kind: 'step',
      text: rest.replace(/^(?:##\[group\]|---\s+|\+\+\+\s+)/, ''),
    };
  if (ERROR_WORD.test(rest))
    return { kind: 'error', text: rest.replace(/^##\[error\]/, '') };
  if (WARNING_WORD.test(rest))
    return { kind: 'warning', text: rest.replace(/^##\[warning\]/, '') };
  return null;
}

function parseLine(full: string): LogLine {
  const hint = colourHint(full);
  let rest = full.replace(ANSI_ANY, '');
  const stamp = STAMP.exec(rest);
  if (stamp) rest = rest.slice(stamp[0].length);
  const out: LogLine = { kind: hint, text: rest };
  // To the millisecond: a longer fraction would outgrow the column.
  if (stamp) out.time = stamp[1].replace(/(\.\d{3})\d+/, '$1');
  return { ...out, ...wordLevel(rest) };
}

// What a log with errors says above itself: the line it opened on, by the
// number the view shows, and how many error lines it holds. Null with none.
export function errorSummary(lines: LogLine[]): string | null {
  const first = lines.findIndex((l) => l.kind === 'error');
  if (first < 0) return null;
  const count = lines.filter((l) => l.kind === 'error').length;
  const number = lines[first].from ?? first + 1;

  return `First error on line ${number}. ${count} error ${count === 1 ? 'line' : 'lines'}.`;
}

// The most raw lines one JSON entry may span. A longer dump stays as lines.
const JSON_MAX_LINES = 500;

// What one line does to the brace depth, worked out once per line so a scan
// from each opener is a sum, not a re-read of the characters (a log of
// unclosed `{` lines would otherwise reread 500 lines per opener). `low` is the
// lowest depth reached inside the line; `bad` marks a line that isn't plain or
// that leaves a string open (a JSON string can't run over a line end).
type Depth = { net: number; low: number; bad: boolean };

type Scan = { net: number; low: number; inString: boolean; escaped: boolean };

function depthOf(line: LogLine): Depth {
  const scan: Scan = { net: 0, low: 0, inString: false, escaped: false };
  for (const ch of line.text) {
    if (scan.inString) inside(scan, ch);
    else if (ch === '"') scan.inString = true;
    else if (ch === '{' || ch === '[') scan.net++;
    else if (ch === '}' || ch === ']') {
      scan.net--;
      if (scan.net < scan.low) scan.low = scan.net;
    }
  }

  return {
    net: scan.net,
    low: scan.low,
    bad: line.kind !== 'plain' || scan.inString,
  };
}

// One character inside a JSON string: a backslash escapes the next, and an
// unescaped quote closes it.
function inside(scan: Scan, ch: string) {
  if (scan.escaped) scan.escaped = false;
  else if (ch === '\\') scan.escaped = true;
  else if (ch === '"') scan.inString = false;
}

// Where a JSON value that opens on line `start` ends: the index of the line on
// which its braces balance, or -1 when they never do within the limit, or the
// span holds a line that isn't usable.
function jsonEnd(depths: Depth[], start: number): number {
  let depth = 0;
  const stop = Math.min(depths.length, start + JSON_MAX_LINES);
  for (let i = start; i < stop; i++) {
    const d = depths[i];
    if (d.bad || depth + d.low < 0) return -1;
    depth += d.net;
    if (depth === 0) return i;
  }

  return -1;
}

// The entry for lines `start` to `end` when together they parse as JSON, or
// null when they don't.
function jsonBlock(
  lines: LogLine[],
  start: number,
  end: number,
): LogLine | null {
  const text = lines
    .slice(start, end + 1)
    .map((l) => l.text)
    .join('\n');
  let json: string;
  try {
    // A preview only: a big integer loses precision and integer-like keys
    // move first. The expanded text is the raw dump.
    json = JSON.stringify(JSON.parse(text));
  } catch {
    return null;
  }
  const block: LogLine = {
    kind: 'plain',
    text,
    from: start + 1,
    to: end + 1,
    json,
  };
  if (lines[start].time) block.time = lines[start].time;
  return block;
}

// Gathers consecutive lines that together are one JSON object or array (it
// opens at the start of a line and parses) into one entry: the text keeps its
// indentation, the time is the first line's, and from/to name the raw lines.
// Every other line passes through with its own number. Raw text is untouched,
// so Copy and Download still give the log as the runner wrote it.
export function groupJsonBlocks(lines: LogLine[]): LogLine[] {
  const out: LogLine[] = [];
  const depths = lines.map(depthOf);
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    const opens = line.kind === 'plain' && /^[{[]/.test(line.text);
    const end = opens ? jsonEnd(depths, i) : -1;
    const block = end > i ? jsonBlock(lines, i, end) : null;
    if (block) {
      out.push(block);
      i = end + 1;
      continue;
    }
    out.push({ ...line, from: i + 1, to: i + 1 });
    i++;
  }

  return out;
}

// The text on a line's number button: its number, or the range an entry covers.
export function lineNumberText(line: { from: number; to: number }): string {
  return line.from === line.to ? `${line.from}` : `${line.from}-${line.to}`;
}

// The name of that button, which holds the visible text (WCAG 2.5.3).
export function copyLinesLabel(from: number, to: number): string {
  return from === to ? copyLineLabel(from) : `Copy lines ${from}-${to}`;
}

// The sentence a copy of one entry earns: its line, or its range of lines.
export function copyLinesStatus(
  from: number,
  to: number,
  outcome: CopyOutcome,
): string {
  if (from === to) return copyLineStatus(from, outcome);
  const range = `${from}-${to}`;
  if (outcome === 'nothing') return `Lines ${range} are empty`;

  return outcome === 'copied'
    ? `Lines ${range} copied`
    : `Couldn't copy lines ${range}.`;
}

// What a line's copy button puts on the clipboard: the line's own text. Not its
// number, its timestamp or its Error/Warning tag, which the dialog draws
// beside the text and which a pasted line doesn't want.
export function lineCopyText(line: LogLine): string {
  return line.text;
}

// The line button's accessible name. It holds the visible number, so voice
// control and screen readers agree with the screen (WCAG 2.5.3).
export function copyLineLabel(n: number): string {
  return `Copy line ${n}`;
}

// The sentence a line copy earns, for the live region and the toast alike. A
// copy the browser refused leaves nothing selected, so it only says so.
export function copyLineStatus(n: number, outcome: CopyOutcome): string {
  if (outcome === 'nothing') return `Line ${n} is empty`;

  return outcome === 'copied' ? `Line ${n} copied` : `Couldn't copy line ${n}.`;
}

const PAGE_LINES = 10;

// Roving tabindex: the line button to focus after `key`, or null when the key
// isn't one that moves. The arrows step one line, Page keys ten, Home and End
// go to the ends; all stop at the ends rather than wrapping.
export function rovingLine(
  current: number,
  key: string,
  count: number,
): number | null {
  if (count <= 0) return null;
  const last = count - 1;
  const to = (i: number) => Math.min(last, Math.max(0, i));
  switch (key) {
    case 'ArrowDown':
      return to(current + 1);
    case 'ArrowUp':
      return to(current - 1);
    case 'PageDown':
      return to(current + PAGE_LINES);
    case 'PageUp':
      return to(current - PAGE_LINES);
    case 'Home':
      return 0;
    case 'End':
      return last;
    default:
      return null;
  }
}
