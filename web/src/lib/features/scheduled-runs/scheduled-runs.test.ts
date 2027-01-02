import { describe, expect, test } from 'bun:test';
import { formatTime } from '#lib/time.svelte.js';
import {
  beforeMiss,
  DEFAULT_SCHEDULE_FILTER,
  failingFor,
  filterRuns,
  forgesOf,
  handRunLine,
  isScheduleFiltered,
  lastRunUntimed,
  notesOf,
  pillOf,
  repoHref,
  repoKey,
  repoOptions,
  runLink,
  type ScheduledRow,
  scheduleFilterFrom,
  scheduleFilterTo,
  scheduleStateOf,
  sortRuns,
  staleReason,
  stateCounts,
  streakOf,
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
  rerun: null,
  runByHand: null,
  lastRunByHand: null,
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
      'Approval',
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

const missed = (over: Partial<NonNullable<ScheduledRow['missed']>> = {}) => ({
  lastRunAt: at(-33),
  firstDueAt: at(-9),
  dueCount: 1,
  ...over,
});

describe('a run that was due and never started', () => {
  test.each(['success', 'failure'])(
    'reads as missed whatever its last run said (%s)',
    (status) => {
      const late = row({ lastRun: run(status), missed: missed() });
      expect(scheduleStateOf(late)).toBe('missed');
      expect(pillOf(late).word).toBe('Missed');
    },
  );

  test('one that never ran is missed too', () => {
    const never = row({
      lastRun: null,
      lastRunStatus: 'none',
      missed: missed({ lastRunAt: null }),
    });
    expect(scheduleStateOf(never)).toBe('missed');
  });

  test('it sorts after the failing rows and has its own filter', () => {
    const rows = [
      row({ name: 'ok' }),
      row({ name: 'late', missed: missed() }),
      row({ name: 'broken', lastRun: run('failure') }),
    ];
    expect(sortRuns(rows, 'status').map((r) => r.name)).toEqual([
      'broken',
      'late',
      'ok',
    ]);
    expect(stateCounts(rows, DEFAULT_SCHEDULE_FILTER).missed).toBe(1);
    expect(
      filterRuns(rows, { ...DEFAULT_SCHEDULE_FILTER, status: 'missed' }).map(
        (r) => r.name,
      ),
    ).toEqual(['late']);
    expect(scheduleFilterFrom({ scheduledStatus: 'missed' }).status).toBe(
      'missed',
    );
  });

  // In the reader's locale, so the words around it are what is pinned.
  const clock = (hours: number) => formatTime(at(hours), 'UTC', NOW);
  const box = (over: Partial<ScheduledRow>) =>
    notesOf(row(over), 'GitHub', NOW, 'UTC').box;

  test('says since when, and when it was due', () => {
    expect(box({ missed: missed() })).toEqual({
      message: `No run since ${clock(-33)}`,
      next: `It was due at ${clock(-9)}.`,
    });
  });

  test('counts more than one', () => {
    expect(box({ missed: missed({ dueCount: 3 }) })?.next).toBe('3 were due.');
    expect(box({ missed: missed({ dueCount: 1000 }) })?.next).toBe(
      '1000 or more were due.',
    );
  });

  test('says so when there never was a run', () => {
    expect(box({ missed: missed({ lastRunAt: null }) })?.message).toBe(
      'No scheduled run yet',
    );
  });

  test('a forge that can’t say whether it’s off says it may be', () => {
    expect(
      notesOf(
        row({ state: 'unknown', missed: missed() }),
        'Forgejo',
        NOW,
        'UTC',
      ).box?.next,
    ).toBe(`It was due at ${clock(-9)}. It may be turned off in Forgejo.`);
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

test('a run waiting for approval keeps those words in its name', () => {
  const pill = pillOf(row({ lastRun: run('awaitingApproval') }));
  expect(pill.name).toContain('Waiting for approval');
});

describe('a run that has no time yet', () => {
  const untimed = (status: string) => ({
    ...(run(status) as NonNullable<ScheduledRow['lastRun']>),
    startedAt: null,
    finishedAt: null,
  });

  test.each(['queued', 'awaitingApproval'])(
    'a %s run is not "none yet"',
    (status) => {
      expect(lastRunUntimed(row({ lastRun: untimed(status) }))).toBe(
        'run not started yet',
      );
    },
  );

  test('a finished run with no time is not known, and no run is none', () => {
    expect(lastRunUntimed(row({ lastRun: untimed('success') }))).toBe(
      'last run not known',
    );
    expect(lastRunUntimed(row({ lastRun: null, lastRunStatus: 'none' }))).toBe(
      'no run yet',
    );
    expect(
      lastRunUntimed(row({ lastRun: null, lastRunStatus: 'unknown' })),
    ).toBe('last run not known');
  });

  test('a waiting run is the newest when sorting by last run', () => {
    const waiting = row({ name: 'Waiting', lastRun: untimed('queued') });
    expect(names(sortRuns([passed, waiting, fresh], 'last'))).toEqual([
      'Waiting',
      passed.name,
      fresh.name,
    ]);
  });
});

describe('a filter that has no rows left', () => {
  const f = { ...DEFAULT_SCHEDULE_FILTER, repo: 'forgejo:acme/gone' };

  test('keeps the chosen repository in the list', () => {
    expect(repoOptions([row()], f)).toContainEqual({
      key: 'forgejo:acme/gone',
      fullName: 'acme/gone',
      forge: 'forgejo',
      count: 0,
    });
  });

  test('keeps the chosen forge among the forges', () => {
    expect(
      forgesOf([row()], { ...DEFAULT_SCHEDULE_FILTER, forge: 'forgejo' }),
    ).toEqual(['forgejo', 'github']);
    expect(forgesOf([row()], DEFAULT_SCHEDULE_FILTER)).toEqual(['github']);
  });
});

describe('where a row links', () => {
  test.each([
    [
      'https://host.test/forgejo/acme/shop/actions?workflow=nightly.yml',
      'https://host.test/forgejo/acme/shop',
    ],
    [
      'https://github.com/Acme/Shop/blob/main/.github/workflows/nightly.yml',
      'https://github.com/Acme/Shop',
    ],
    ['not a url', null],
    ['javascript:alert(1)//acme/shop/', null],
    ['https://host.test/elsewhere', null],
  ])('the repository of %s', (url, repo) => {
    expect(repoHref(row({ url }))).toBe(repo);
  });

  test('the run when there is one to open, else the workflow', () => {
    expect(runLink(row())).toEqual({
      href: 'https://example.test/run/1',
      word: 'Open run',
    });
    expect(runLink(row({ state: 'disabledManually' }))).toEqual({
      href: 'https://example.test/wf',
      word: 'Open workflow',
    });
    expect(runLink(row({ url: 'nope', lastRun: null }))).toBe(null);
  });
});

describe('why a row is stale', () => {
  const why = (
    over: Partial<ScheduledRow>,
    unread: Parameters<typeof staleReason>[3] = [],
    trouble: string | null = null,
  ) => staleReason(row(over), 'GitHub', trouble, unread, NOW);
  const listing = (reason: string, readAt: string | null) =>
    ({ forge: 'github', fullName: 'acme/shop', reason, readAt }) as Parameters<
      typeof staleReason
    >[3][number];

  test('nothing for a row read at the last try', () => {
    expect(why({})).toBe(null);
  });

  test('the forge’s trouble when it has one', () => {
    expect(why({}, [], 'GitHub can’t be read.')).toBe('GitHub can’t be read.');
  });

  test.each([
    ['failed', 'GitHub refused or failed the last read'],
    ['budget', 'GitHub’s request limit is used up'],
    ['notReadYet', 'haven’t been listed again yet'],
  ])('a repository not listed again: %s', (reason, said) => {
    const text = why({}, [listing(reason, at(-3))]);
    expect(text).toContain(said);
    expect(text).toContain('This row is as read 3 h ago.');
  });

  test('a repository never read says nothing about a row', () => {
    expect(why({}, [listing('failed', null)])).toBe(null);
  });

  test.each([
    ['failed', 'GitHub refused or failed the last read of its runs.'],
    ['budget', 'GitHub’s request limit is used up'],
    ['outOfReach', 'further back than the board now looks'],
    ['notReadYet', 'haven’t been read again yet'],
  ])('runs not read again: %s', (lastRunReason, said) => {
    const text = why({
      lastRunStatus: 'unknown',
      lastRunReason: lastRunReason as ScheduledRow['lastRunReason'],
      lastRunReadAt: at(-2),
    });
    expect(text).toContain(said);
    expect(text).toContain('The run shown was read 2 h ago.');
  });
});

describe('the failing streak of a row', () => {
  const since = { failingSince: at(-73), lastRun: run('failure') };

  test('shows on a failing row', () => {
    expect(streakOf(row(since), NOW)).toBe('Failing for 3 days');
  });

  test('not on a turned-off or missed one', () => {
    expect(streakOf(row({ ...since, state: 'disabledManually' }), NOW)).toBe(
      null,
    );
    expect(streakOf(row({ ...since, missed: missed() }), NOW)).toBe(null);
  });
});

describe('a run by hand', () => {
  const missed = { lastRunAt: at(-60), firstDueAt: at(-10), dueCount: 1 };
  const cannot = {
    available: false,
    code: 'permission' as const,
    reason: 'Your connection can’t start it.',
  };
  const item = (over: Partial<ScheduledRow>) =>
    ({
      state: 'active',
      missed: null,
      lastRun: null,
      lastRunStatus: 'none',
      runByHand: null,
      lastRunByHand: null,
      ...over,
    }) as ScheduledRow;

  test('why it can’t be started follows what the row already says', () => {
    const over = notesOf(
      item({ missed, runByHand: cannot }),
      'GitHub',
      NOW,
      'UTC',
    );
    expect(over.box?.next).toEndWith(' Your connection can’t start it.');
    expect(notesOf(item({ runByHand: cannot }), 'GitHub', NOW).line).toBe(
      cannot.reason,
    );
  });

  test('a turned-off row says nothing more', () => {
    const off = item({ state: 'disabledManually', runByHand: cannot });
    expect(notesOf(off, 'GitHub', NOW).line).toBe('Turned off by hand');
  });

  test.each([
    ['success', 'passed'],
    ['failure', 'failed'],
    ['running', 'running'],
    ['queued', 'queued'],
    ['awaitingApproval', 'waiting for approval'],
    ['cancelled', 'cancelled'],
    ['skipped', 'skipped'],
    ['other', 'finished'],
  ])('a run in %s reads %s', (status, word) => {
    const lastRunByHand = run(status, -2);
    expect(handRunLine(item({ lastRunByHand }))).toEqual({
      at: at(-2),
      outcome: word,
    });
  });

  test('a run from before the miss is not told as one since it', () => {
    const missed = {
      lastRunAt: null,
      firstDueAt: '2026-03-10T11:00:00Z',
      dueCount: 1,
    } as ScheduledRow['missed'];
    const lastRunByHand = run('success', -2);
    expect(handRunLine(item({ lastRunByHand, missed }))).toBeNull();
    expect(beforeMiss(item({ lastRunByHand, missed }))).toBe(true);
    expect(beforeMiss(item({ lastRunByHand }))).toBe(false);
  });

  test('a run with no time yet, and no run at all', () => {
    const lastRunByHand = {
      ...run('queued'),
      startedAt: null,
      finishedAt: null,
    } as ScheduledRow['lastRunByHand'];
    expect(handRunLine(item({ lastRunByHand }))).toEqual({
      at: null,
      outcome: 'queued',
    });
    expect(handRunLine(item({}))).toBeNull();
  });
});
