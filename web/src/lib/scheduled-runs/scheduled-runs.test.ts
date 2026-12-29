import { describe, expect, test } from 'bun:test';
import {
  DEFAULT_SCHEDULE_FILTER,
  failingFor,
  filterRuns,
  isScheduleFiltered,
  notesOf,
  pillOf,
  repoKey,
  repoOptions,
  type ScheduledRow,
  scheduleFilterFrom,
  scheduleFilterTo,
  scheduleStateOf,
  sortRuns,
  stateCounts,
  until,
} from './scheduled-runs.js';

const NOW = Date.parse('2026-03-10T12:00:00Z');
const HOUR = 3_600_000;
const at = (hours: number) => new Date(NOW + hours * HOUR).toISOString();

const run = (status: string, hours = -9) =>
  ({
    id: 1,
    status,
    url: 'https://example.test/run/1',
    commit: 'd98f3c2',
    startedAt: at(hours),
    finishedAt: at(hours),
  }) as ScheduledRow['lastRun'];

const row = (over: Partial<ScheduledRow> = {}): ScheduledRow => ({
  forge: 'github',
  fullName: 'acme/shop',
  workflow: 'nightly.yml',
  name: 'Nightly tests',
  url: 'https://example.test/wf',
  schedules: [{ cron: '0 3 * * *' }],
  state: 'active',
  dispatchable: false,
  since: at(-500),
  nextRunAt: at(15),
  lastRunStatus: 'run',
  lastRunReadAt: at(0),
  lastRun: run('success'),
  failingSince: null,
  missed: null,
  ...over,
});

describe('the state of a row', () => {
  test.each([
    ['failure', 'failed'],
    ['success', 'passed'],
    ['running', 'running'],
    ['queued', 'running'],
    ['awaitingApproval', 'running'],
    ['cancelled', 'cancelled'],
    ['skipped', 'skipped'],
    ['other', 'unknown'],
  ])('a last run that is %s reads as %s', (status, state) => {
    expect(scheduleStateOf(row({ lastRun: run(status) }))).toBe(state as never);
  });

  test('a turned-off workflow is off whatever its last run said', () => {
    for (const state of [
      'disabledInactivity',
      'disabledManually',
      'disabledFork',
    ] as const)
      expect(scheduleStateOf(row({ state, lastRun: run('failure') }))).toBe(
        'off',
      );
  });

  test('a workflow with no scheduled run has no runs yet', () => {
    expect(scheduleStateOf(row({ lastRunStatus: 'none', lastRun: null }))).toBe(
      'new',
    );
  });

  test('a run that could not be read is not known, never "no runs yet"', () => {
    expect(
      scheduleStateOf(
        row({ lastRunStatus: 'unknown', lastRun: null, state: 'unknown' }),
      ),
    ).toBe('unknown');
  });

  test('an earlier answer is kept while the run cannot be read', () => {
    expect(
      scheduleStateOf(
        row({ lastRunStatus: 'unknown', lastRun: run('failure') }),
      ),
    ).toBe('failed');
  });
});

describe('the pill', () => {
  test.each([
    [row({ lastRun: run('failure') }), 'Failed', 'failure filled', 1],
    [row(), 'Passed', 'success filled', 1],
    [row({ lastRun: run('running') }), 'Running', 'pending', undefined],
    [row({ lastRun: run('queued') }), 'Queued', 'pending', undefined],
    [
      row({ lastRun: run('awaitingApproval') }),
      'Waiting for approval',
      'pending',
      undefined,
    ],
    [row({ state: 'disabledManually' }), 'Turned off', 'cancelled', undefined],
    [
      row({ state: 'disabledInactivity' }),
      'Turned off',
      'none awaiting',
      undefined,
    ],
    [
      row({ lastRunStatus: 'none', lastRun: null }),
      'No runs yet',
      'none',
      undefined,
    ],
    [
      row({ lastRunStatus: 'unknown', lastRun: null }),
      'Not known',
      'none',
      undefined,
    ],
  ])('of row %# says %s', (r, word, cls, fill) => {
    const pill = pillOf(r);
    expect(pill.word).toBe(word);
    expect(pill.classes).toContain(cls);
    expect(pill.fill).toBe(fill as never);
  });
});

describe('what a row says under its schedule', () => {
  const notes = (over: Partial<ScheduledRow>) => notesOf(row(over), 'GitHub');

  test('nothing for a row that needs no explaining', () => {
    expect(notes({})).toEqual({ line: null, box: null });
  });

  test('who turned a workflow off, and how to undo it', () => {
    expect(notes({ state: 'disabledInactivity' }).box).toEqual({
      message: 'Turned off by GitHub',
      next: 'This repository had no activity for 60 days. Turn the workflow on again on GitHub.',
    });
    expect(notes({ state: 'disabledManually' }).line).toBe(
      'Turned off by hand',
    );
    expect(notes({ state: 'disabledFork' }).line).toBe(
      'GitHub turns schedules off in forks.',
    );
  });

  test.each([
    ['notReadYet', 'Its runs haven’t been read yet.'],
    [
      'budget',
      'GitHub’s request limit is used up, so its runs couldn’t be read.',
    ],
    ['failed', 'GitHub refused or failed the last read of its runs.'],
    [
      'outOfReach',
      'Its last scheduled run is further back than the board looks.',
    ],
  ] as const)('why its runs are not known: %s', (lastRunReason, line) => {
    expect(
      notes({ lastRunStatus: 'unknown', lastRun: null, lastRunReason }).line,
    ).toBe(line);
  });
});

describe('failing for', () => {
  test('counts whole days of the streak', () => {
    expect(failingFor(at(-73), NOW)).toBe('Failing for 3 days');
    expect(failingFor(at(-25), NOW)).toBe('Failing for 1 day');
  });

  test('says nothing under a day or with no start', () => {
    expect(failingFor(at(-5), NOW)).toBeNull();
    expect(failingFor(null, NOW)).toBeNull();
  });
});

describe('the time until the next run', () => {
  test.each([
    [0.5, 'in 30m'],
    [15, 'in 15h'],
    [72, 'in 3d'],
    [-1, 'due now'],
    [0, 'due now'],
  ])('%s hours ahead reads "%s"', (hours, said) => {
    expect(until(at(hours), NOW)).toBe(said);
  });
});

const names = (rows: ScheduledRow[]) => rows.map((r) => r.name);

const failed = row({
  name: 'failed',
  lastRun: run('failure', -9),
  nextRunAt: at(20),
});
const offIdle = row({
  name: 'off by inactivity',
  state: 'disabledInactivity',
  lastRun: run('success', -900),
  nextRunAt: null,
});
const offHand = row({
  name: 'off by hand',
  state: 'disabledManually',
  lastRun: run('success', -800),
  nextRunAt: null,
});
const running = row({
  name: 'running',
  fullName: 'acme/api',
  forge: 'forgejo',
  lastRun: run('running', -0.1),
  nextRunAt: at(6),
});
const passed = row({
  name: 'passed',
  lastRun: run('success', -2),
  nextRunAt: at(1),
});
const fresh = row({
  name: 'new',
  lastRunStatus: 'none',
  lastRun: null,
  nextRunAt: at(3),
});
const all = [offHand, passed, fresh, running, offIdle, failed];

describe('sorting', () => {
  test('by status puts failures first and a quiet turned-off last', () => {
    expect(names(sortRuns(all, 'status'))).toEqual([
      'failed',
      'off by inactivity',
      'running',
      'passed',
      'new',
      'off by hand',
    ]);
  });

  test('by next run puts the soonest first and those with none last', () => {
    expect(names(sortRuns(all, 'next')).slice(0, 4)).toEqual([
      'passed',
      'new',
      'running',
      'failed',
    ]);
  });

  test('by last run puts the newest first and those with none last', () => {
    expect(names(sortRuns(all, 'last'))).toEqual([
      'running',
      'passed',
      'failed',
      'off by hand',
      'off by inactivity',
      'new',
    ]);
  });

  test('by repository groups a repository’s rows', () => {
    expect(sortRuns(all, 'repo')[0].fullName).toBe('acme/api');
  });
});

describe('filtering', () => {
  const by = (over: object) =>
    names(filterRuns(all, { ...DEFAULT_SCHEDULE_FILTER, ...over }));

  test('by status, forge and repository', () => {
    expect(by({ status: 'off' })).toEqual(['off by hand', 'off by inactivity']);
    expect(by({ forge: 'forgejo' })).toEqual(['running']);
    expect(by({ repo: repoKey(running) })).toEqual(['running']);
  });

  test('searches the workflow, its file and the repository', () => {
    expect(by({ query: 'FAILED' })).toEqual(['failed']);
    expect(by({ query: 'acme/api' })).toEqual(['running']);
    expect(by({ query: 'nightly.yml' })).toHaveLength(6);
    expect(by({ query: 'zzz' })).toEqual([]);
  });

  test('a status counts the rows the other filters keep', () => {
    const counts = stateCounts(all, {
      ...DEFAULT_SCHEDULE_FILTER,
      status: 'failed',
      forge: 'forgejo',
    });
    expect(counts.running).toBe(1);
    expect(counts.failed).toBe(0);
    expect(counts.all).toBe(1);
  });

  test('a repository option counts its rows', () => {
    expect(repoOptions(all, DEFAULT_SCHEDULE_FILTER)).toEqual([
      {
        key: 'forgejo:acme/api',
        fullName: 'acme/api',
        forge: 'forgejo',
        count: 1,
      },
      {
        key: 'github:acme/shop',
        fullName: 'acme/shop',
        forge: 'github',
        count: 5,
      },
    ]);
  });

  test('knows whether anything narrows the list', () => {
    expect(isScheduleFiltered(DEFAULT_SCHEDULE_FILTER)).toBe(false);
    expect(
      isScheduleFiltered({ ...DEFAULT_SCHEDULE_FILTER, sort: 'repo' }),
    ).toBe(false);
    expect(isScheduleFiltered({ ...DEFAULT_SCHEDULE_FILTER, query: 'a' })).toBe(
      true,
    );
  });
});

describe('the saved filters', () => {
  test('come back as they were saved', () => {
    const filter = {
      status: 'failed',
      forge: 'github',
      repo: 'github:acme/shop',
      query: 'night',
      sort: 'next',
    } as const;
    expect(scheduleFilterFrom(scheduleFilterTo(filter))).toEqual(filter);
  });

  test('keep their own keys beside the branch filters', () => {
    for (const key of Object.keys(scheduleFilterTo(DEFAULT_SCHEDULE_FILTER)))
      expect(key.startsWith('scheduled')).toBe(true);
  });

  test('fall back on values this page does not know', () => {
    expect(
      scheduleFilterFrom({ scheduledStatus: 'nope', scheduledSort: 'nope' }),
    ).toEqual(DEFAULT_SCHEDULE_FILTER);
    expect(scheduleFilterFrom(undefined)).toEqual(DEFAULT_SCHEDULE_FILTER);
  });
});
