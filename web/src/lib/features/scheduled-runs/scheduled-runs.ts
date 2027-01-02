// What the Scheduled runs tab makes of the facts the server sends: each row's
// state and pill, the order, the filters and what is remembered of them.

import type { Schema } from '#lib/data/api.js';
import { httpHref } from '#lib/main-branches.js';
import { ago, effectiveZone, formatTime } from '#lib/time.svelte.js';
import { type CiPillModel, ciPillModel } from '#lib/ui/ci-pill-model.js';

export type ScheduledRow = Schema<'ScheduledWorkflow'>;
export type ScheduledRead = Schema<'ScheduledWorkflows'>;

// In the order the status sort and the filter pills follow.
export const SCHEDULE_STATES = [
  { id: 'failed', label: 'Failing' },
  { id: 'missed', label: 'Missed' },
  { id: 'off', label: 'Turned off' },
  { id: 'running', label: 'Running' },
  { id: 'passed', label: 'Passing' },
  { id: 'cancelled', label: 'Cancelled' },
  { id: 'skipped', label: 'Skipped' },
  { id: 'new', label: 'No runs yet' },
  { id: 'unknown', label: 'Not known' },
] as const;

export type ScheduleState = (typeof SCHEDULE_STATES)[number]['id'];

export const SCHEDULE_SORTS = [
  { value: 'status', label: 'Sorted by Status' },
  { value: 'next', label: 'Sorted by Next run' },
  { value: 'last', label: 'Sorted by Last run' },
  { value: 'repo', label: 'Sorted by Repository' },
] as const;

export type ScheduleSort = (typeof SCHEDULE_SORTS)[number]['value'];

const RUN_STATES: Record<string, ScheduleState> = {
  failure: 'failed',
  success: 'passed',
  running: 'running',
  queued: 'running',
  awaitingApproval: 'running',
  cancelled: 'cancelled',
  skipped: 'skipped',
};

export const isOff = (row: ScheduledRow) => row.state.startsWith('disabled');

/**
 * A turned-off workflow is off whatever its last run said, and one that missed
 * a run is missed however the run before it went.
 */
export function scheduleStateOf(row: ScheduledRow): ScheduleState {
  if (isOff(row)) return 'off';
  if (row.missed) return 'missed';
  if (row.lastRun) return RUN_STATES[row.lastRun.status] ?? 'unknown';
  return row.lastRunStatus === 'none' ? 'new' : 'unknown';
}

type Face = { cls: string; glyph: string; word: string };

const FACES: Record<ScheduleState, Face> = {
  failed: { cls: 'failure filled', glyph: 'failure', word: 'Failed' },
  missed: { cls: 'none awaiting', glyph: 'not_started', word: 'Missed' },
  off: { cls: 'cancelled', glyph: 'cancelled', word: 'Turned off' },
  running: { cls: 'pending', glyph: 'running', word: 'Running' },
  passed: { cls: 'success filled', glyph: 'success', word: 'Passed' },
  cancelled: { cls: 'cancelled', glyph: 'cancelled', word: 'Cancelled' },
  skipped: { cls: 'none', glyph: 'skipped', word: 'Skipped' },
  new: { cls: 'none', glyph: 'skipped', word: 'No runs yet' },
  unknown: { cls: 'none', glyph: 'unknown', word: 'Not known' },
};

// What a run still on its way is called.
const WAITING_WORDS: Record<string, string> = {
  queued: 'Queued',
  awaitingApproval: 'Waiting for approval',
};

/** The status pill of a row. */
export function pillOf(row: ScheduledRow): CiPillModel {
  const state = scheduleStateOf(row);
  const face: Face & { awaiting?: boolean } = { ...FACES[state] };
  if (state === 'running')
    face.word = WAITING_WORDS[row.lastRun?.status ?? ''] ?? face.word;
  // The words don't fit the pill, which says "Approval" and keeps them in its
  // name, as on Deployments.
  if (state === 'running' && row.lastRun?.status === 'awaitingApproval') {
    face.glyph = 'awaiting_approval';
    face.awaiting = true;
  }
  // The one turned off by nobody's choice asks for someone.
  if (row.state === 'disabledInactivity') face.cls = 'none awaiting';
  const model = ciPillModel(face);
  const full = state === 'failed' || state === 'passed';
  return full ? { ...model, fill: 1 } : model;
}

export type RowNotes = {
  line: string | null;
  box: { message: string; next: string } | null;
};

function unknownLine(row: ScheduledRow, forge: string): string | null {
  switch (row.lastRunReason) {
    case 'notReadYet':
      return 'Its runs haven’t been read yet.';
    case 'budget':
      return `${forge}’s request limit is used up, so its runs couldn’t be read.`;
    case 'failed':
      return `${forge} refused or failed the last read of its runs.`;
    case 'outOfReach':
      return 'Its last scheduled run is further back than the board looks.';
    default:
      return null;
  }
}

// The server counts due times up to a limit, which then means that or more.
const DUE_LIMIT = 1000;

function missedBox(
  row: ScheduledRow,
  missed: NonNullable<ScheduledRow['missed']>,
  forge: string,
  when: (iso: string) => string,
): NonNullable<RowNotes['box']> {
  const { lastRunAt, firstDueAt, dueCount } = missed;
  const more = dueCount >= DUE_LIMIT ? ' or more' : '';
  const due =
    dueCount > 1
      ? `${dueCount}${more} were due.`
      : `It was due at ${when(firstDueAt)}.`;
  // With no state from the forge, turned off can't be ruled out.
  const off =
    row.state === 'unknown' ? ` It may be turned off in ${forge}.` : '';
  return {
    message: lastRunAt
      ? `No run since ${when(lastRunAt)}`
      : 'No scheduled run yet',
    next: due + off,
  };
}

// What a run started by hand is at.
const HAND_WORDS: Record<string, string> = {
  success: 'passed',
  failure: 'failed',
  running: 'running',
  queued: 'queued',
  awaitingApproval: 'waiting for approval',
  cancelled: 'cancelled',
  skipped: 'skipped',
};

/**
 * Whether the row's run by hand was made before the run it missed was due. The
 * server sends such a run only for the failure before the miss.
 */
export function beforeMiss(row: ScheduledRow): boolean {
  const at = row.lastRunByHand?.startedAt ?? row.lastRunByHand?.finishedAt;
  if (!at || !row.missed) return false;
  return Date.parse(at) < Date.parse(row.missed.firstDueAt);
}

/** What became of the run started by hand, and when, or null with none. */
export function handRunLine(
  row: ScheduledRow,
): { at: string | null; outcome: string } | null {
  const run = row.lastRunByHand;
  if (!run || beforeMiss(row)) return null;
  return {
    at: run.finishedAt ?? run.startedAt ?? null,
    outcome: HAND_WORDS[run.status] ?? 'finished',
  };
}

/** The line or box a row carries to explain itself. */
export function notesOf(
  row: ScheduledRow,
  forge: string,
  now: number = Date.now(),
  zone: string = effectiveZone(),
): RowNotes {
  const notes = stateNotes(row, forge, now, zone);
  const { runByHand } = row;
  // A turned-off row has already said why.
  if (!runByHand || runByHand.available || isOff(row)) return notes;
  const why = runByHand.reason ?? null;
  if (!notes.box) return { ...notes, line: why };
  const next = [notes.box.next, why].filter(Boolean).join(' ');
  return { ...notes, box: { ...notes.box, next } };
}

function stateNotes(
  row: ScheduledRow,
  forge: string,
  now: number,
  zone: string,
): RowNotes {
  if (row.missed && !isOff(row)) {
    const when = (iso: string) => formatTime(iso, zone, now);
    return { line: null, box: missedBox(row, row.missed, forge, when) };
  }
  if (row.state === 'disabledInactivity')
    return {
      line: null,
      box: {
        message: `Turned off by ${forge}`,
        next: `This repository had no activity for 60 days. Turn the workflow on again on ${forge}.`,
      },
    };
  if (row.state === 'disabledManually')
    return { line: 'Turned off by hand', box: null };
  if (row.state === 'disabledFork')
    return { line: `${forge} turns schedules off in forks.`, box: null };
  const line =
    scheduleStateOf(row) === 'unknown' ? unknownLine(row, forge) : null;
  return { line, box: null };
}

// Why a repository's workflows weren't listed again.
function unlistedCause(reason: string, forge: string): string {
  if (reason === 'notReadYet')
    return 'This repository’s workflows haven’t been listed again yet.';
  return reason === 'budget'
    ? `${forge}’s request limit is used up, so this repository’s workflows couldn’t be listed again.`
    : `${forge} refused or failed the last read of this repository’s workflows.`;
}

// Why a row's run wasn't read again.
function rereadCause(row: ScheduledRow, forge: string): string {
  switch (row.lastRunReason) {
    case 'notReadYet':
      return 'Its runs haven’t been read again yet.';
    case 'budget':
      return `${forge}’s request limit is used up, so its runs couldn’t be read again.`;
    case 'failed':
      return `${forge} refused or failed the last read of its runs.`;
    case 'outOfReach':
      return 'Its last scheduled run is further back than the board now looks.';
    default:
      return 'Its runs couldn’t be read again.';
  }
}

/**
 * Why a row shows something read earlier than the newest try, or null when it
 * doesn't. `trouble` is what the forge's banner says, when it has one.
 */
export function staleReason(
  row: ScheduledRow,
  forge: string,
  trouble: string | null,
  unread: ScheduledRead['unread'],
  now: number,
): string | null {
  if (trouble) return trouble;
  const listed = unread.find((r) => r.readAt && repoKey(r) === repoKey(row));
  if (listed?.readAt) {
    const cause = unlistedCause(listed.reason, forge);
    return `${cause} This row is as read ${ago(listed.readAt, now)}.`;
  }
  if (row.lastRunStatus !== 'unknown' || !row.lastRun) return null;
  const when = row.lastRunReadAt
    ? ` The run shown was read ${ago(row.lastRunReadAt, now)}.`
    : '';
  return rereadCause(row, forge) + when;
}

const DAY = 86_400_000;

export function failingFor(since: string | null, now: number): string | null {
  if (!since) return null;
  const days = Math.floor((now - Date.parse(since)) / DAY);
  if (days < 1) return null;
  return `Failing for ${days} ${days === 1 ? 'day' : 'days'}`;
}

/** A row's streak, where its status is still about that failure. */
export function streakOf(row: ScheduledRow, now: number): string | null {
  const state = scheduleStateOf(row);
  return state === 'off' || state === 'missed'
    ? null
    : failingFor(row.failingSince, now);
}

/** How long until a time still to come. */
export function until(iso: string, now: number): string {
  const minutes = Math.ceil((Date.parse(iso) - now) / 60_000);
  if (minutes <= 0) return 'due now';
  if (minutes < 60) return `in ${minutes}m`;
  const hours = Math.round(minutes / 60);
  return hours < 48 ? `in ${hours}h` : `in ${Math.round(hours / 24)}d`;
}

export const lastRunAt = (row: ScheduledRow) =>
  row.lastRun?.startedAt ?? row.lastRun?.finishedAt ?? null;

export const isWaiting = (row: ScheduledRow) =>
  Object.hasOwn(WAITING_WORDS, row.lastRun?.status ?? '');

/** The last run's line when there is no time to show. */
export function lastRunUntimed(row: ScheduledRow): string {
  if (isWaiting(row)) return 'run not started yet';
  return !row.lastRun && row.lastRunStatus === 'none'
    ? 'no run yet'
    : 'last run not known';
}

// A run that waits to start is newer than any that has started.
function lastRunOrder(row: ScheduledRow): number {
  const at = lastRunAt(row);
  if (at) return Date.parse(at);
  return isWaiting(row) ? Number.MAX_SAFE_INTEGER : 0;
}

/**
 * The repository's page, cut from the workflow's so that a forge served under
 * a sub-path keeps it.
 */
export function repoHref(row: ScheduledRow): string | null {
  const url = httpHref(row.url);
  const path = `/${row.fullName}/`.toLowerCase();
  const found = url ? url.toLowerCase().indexOf(path) : -1;
  return url && found >= 0 ? url.slice(0, found + path.length - 1) : null;
}

/** The row's button: the run when there is something to see in it. */
export function runLink(
  row: ScheduledRow,
): { href: string; word: 'Open run' | 'Open workflow' } | null {
  const opensRun = !['off', 'missed', 'unknown'].includes(scheduleStateOf(row));
  const run = opensRun && row.lastRun ? httpHref(row.lastRun.url) : null;
  if (run) return { href: run, word: 'Open run' };
  const workflow = httpHref(row.url);
  return workflow ? { href: workflow, word: 'Open workflow' } : null;
}

export const repoKey = (row: { forge: string; fullName: string }) =>
  `${row.forge}:${row.fullName}`;

export const rowKey = (row: ScheduledRow) => `${repoKey(row)}:${row.workflow}`;

const byRepo = (a: ScheduledRow, b: ScheduledRow) =>
  a.fullName.localeCompare(b.fullName) ||
  a.forge.localeCompare(b.forge) ||
  a.name.localeCompare(b.name);

const time = (iso: string | null, none: number) =>
  iso ? Date.parse(iso) : none;

// Those with no time go last in both directions.
const byNext = (a: ScheduledRow, b: ScheduledRow) =>
  time(a.nextRunAt, Number.MAX_SAFE_INTEGER) -
  time(b.nextRunAt, Number.MAX_SAFE_INTEGER);

// How much a row wants attention: its state's place, with a workflow somebody
// turned off behind everything.
function rank(row: ScheduledRow): number {
  if (isOff(row) && row.state !== 'disabledInactivity')
    return SCHEDULE_STATES.length;
  const state = scheduleStateOf(row);
  return SCHEDULE_STATES.findIndex((s) => s.id === state);
}

const ORDERS: Record<
  ScheduleSort,
  (a: ScheduledRow, b: ScheduledRow) => number
> = {
  status: (a, b) => rank(a) - rank(b) || byNext(a, b),
  next: byNext,
  last: (a, b) => lastRunOrder(b) - lastRunOrder(a),
  repo: () => 0,
};

export function sortRuns(
  rows: ScheduledRow[],
  sort: ScheduleSort,
): ScheduledRow[] {
  return [...rows].sort((a, b) => ORDERS[sort](a, b) || byRepo(a, b));
}

export type ScheduleFilter = {
  status: ScheduleState | 'all';
  forge: string;
  repo: string;
  query: string;
  sort: ScheduleSort;
};

export const DEFAULT_SCHEDULE_FILTER: ScheduleFilter = {
  status: 'all',
  forge: 'all',
  repo: '',
  query: '',
  sort: 'status',
};

export const isScheduleFiltered = (f: ScheduleFilter) =>
  f.status !== 'all' || f.forge !== 'all' || f.repo !== '' || f.query !== '';

export function filterRuns(
  rows: ScheduledRow[],
  f: ScheduleFilter,
): ScheduledRow[] {
  const term = f.query.trim().toLowerCase();
  return rows.filter(
    (row) =>
      (f.status === 'all' || scheduleStateOf(row) === f.status) &&
      (f.forge === 'all' || row.forge === f.forge) &&
      (f.repo === '' || repoKey(row) === f.repo) &&
      `${row.name} ${row.workflow} ${row.fullName}`
        .toLowerCase()
        .includes(term),
  );
}

/** How many rows each status would show under the other filters. */
export function stateCounts(
  rows: ScheduledRow[],
  f: ScheduleFilter,
): Record<ScheduleState | 'all', number> {
  const kept = filterRuns(rows, { ...f, status: 'all' });
  const counts = Object.fromEntries(
    SCHEDULE_STATES.map((s) => [s.id, 0]),
  ) as Record<ScheduleState | 'all', number>;
  counts.all = kept.length;
  for (const row of kept) counts[scheduleStateOf(row)] += 1;
  return counts;
}

export type RepoOption = {
  key: string;
  fullName: string;
  forge: string;
  count: number;
};

/** The forges with rows, and the chosen one though it has none. */
export function forgesOf(rows: ScheduledRow[], f: ScheduleFilter): string[] {
  const chosen = f.forge === 'all' ? [] : [f.forge];
  return [
    ...new Set([...rows.map((r) => r.forge as string), ...chosen]),
  ].sort();
}

/**
 * The repositories the other filters still have rows for, and the chosen one
 * though it has none, so the select never goes blank while it applies.
 */
export function repoOptions(
  rows: ScheduledRow[],
  f: ScheduleFilter,
): RepoOption[] {
  const found = new Map<string, RepoOption>();
  for (const row of sortRuns(filterRuns(rows, { ...f, repo: '' }), 'repo')) {
    const key = repoKey(row);
    const option = found.get(key) ?? {
      key,
      fullName: row.fullName,
      forge: row.forge,
      count: 0,
    };
    option.count += 1;
    found.set(key, option);
  }
  if (f.repo && !found.has(f.repo)) {
    const colon = f.repo.indexOf(':');
    found.set(f.repo, {
      key: f.repo,
      forge: f.repo.slice(0, colon),
      fullName: f.repo.slice(colon + 1),
      count: 0,
    });
  }
  return [...found.values()];
}

// The saved filters share the Branches page's group, under keys of their own.
export function scheduleFilterTo(f: ScheduleFilter): Record<string, string> {
  return {
    scheduledStatus: f.status,
    scheduledForge: f.forge,
    scheduledRepo: f.repo,
    scheduledSearch: f.query,
    scheduledSort: f.sort,
  };
}

export function scheduleFilterFrom(
  saved: Record<string, unknown> | undefined,
): ScheduleFilter {
  const text = (key: string, fallback: string) => {
    const value = saved?.[key];
    return typeof value === 'string' ? value : fallback;
  };
  const known = <T extends string>(
    value: string,
    list: readonly T[],
    fallback: T,
  ) => (list.includes(value as T) ? (value as T) : fallback);
  return {
    status: known<ScheduleFilter['status']>(
      text('scheduledStatus', 'all'),
      ['all', ...SCHEDULE_STATES.map((s) => s.id)],
      'all',
    ),
    forge: text('scheduledForge', 'all'),
    repo: text('scheduledRepo', ''),
    query: text('scheduledSearch', ''),
    sort: known(
      text('scheduledSort', 'status'),
      SCHEDULE_SORTS.map((s) => s.value),
      'status',
    ),
  };
}
