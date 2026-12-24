/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import {
  countsFor,
  defaultFilters,
  edgeOf,
  emptyText,
  filterMilestones,
  isDefault,
  type ListedMilestone,
  PAGE_SIZE,
  pageOf,
  progressNote,
  sortMilestones,
} from './milestones-view';

const TODAY = '2026-12-20';

const ms = (over: Partial<ListedMilestone> = {}): ListedMilestone => ({
  forge: 'github',
  repo: 'demo-org/gadget-api',
  number: 1,
  title: 'v2.1 release',
  description: 'Ship the gadget.',
  state: 'open',
  dueOn: null,
  openCount: 3,
  closedCount: 4,
  url: 'https://github.com/demo-org/gadget-api/milestone/1',
  updatedAt: '2026-12-10T10:00:00Z',
  ...over,
});

describe('the default view', () => {
  test('shows open milestones only, with no other filter', () => {
    expect(defaultFilters()).toEqual({
      state: 'open',
      due: 'any',
      forge: '',
      search: '',
    });
    expect(isDefault(defaultFilters())).toBe(true);
    expect(isDefault({ ...defaultFilters(), state: 'all' })).toBe(false);
  });

  test('pages hold 25, as the other overviews', () => {
    expect(PAGE_SIZE).toBe(25);
  });
});

describe('filtering', () => {
  const list = [
    ms({ number: 1, dueOn: '2026-12-15' }),
    ms({ number: 2, dueOn: '2026-12-26' }),
    ms({ number: 3, dueOn: '2027-02-01' }),
    ms({ number: 4, dueOn: null }),
    ms({ number: 5, state: 'closed', dueOn: '2026-11-01', openCount: 0 }),
    ms({ number: 6, forge: 'forgejo', repo: 'demo-org/forge-tools' }),
  ];
  const nums = (f: Partial<ReturnType<typeof defaultFilters>>) =>
    filterMilestones(list, { ...defaultFilters(), ...f }, TODAY).map(
      (m) => m.number,
    );

  test('open by default, closed or all on request', () => {
    expect(nums({})).toEqual([1, 2, 3, 4, 6]);
    expect(nums({ state: 'closed' })).toEqual([5]);
    expect(nums({ state: 'all' })).toEqual([1, 2, 3, 4, 5, 6]);
  });

  test('overdue is an open milestone past its due date', () => {
    expect(nums({ due: 'overdue' })).toEqual([1]);
    expect(nums({ due: 'overdue', state: 'all' })).toEqual([1]);
  });

  test('a milestone due today is not overdue, but is in the next 14 days', () => {
    const today = [ms({ number: 7, dueOn: TODAY })];
    const hits = (due: 'overdue' | 'soon') =>
      filterMilestones(today, { ...defaultFilters(), due }, TODAY).length;
    expect(hits('overdue')).toBe(0);
    expect(hits('soon')).toBe(1);
    const counts = countsFor(today, defaultFilters(), TODAY);
    expect(counts.due.overdue).toBe(0);
    expect(counts.due.soon).toBe(1);
  });

  test('next 14 days reaches today and the 14th day after it', () => {
    expect(nums({ due: 'soon' })).toEqual([2]);
    const edge = [
      ms({ number: 7, dueOn: '2026-12-20' }),
      ms({ number: 8, dueOn: '2027-01-03' }),
      ms({ number: 9, dueOn: '2027-01-04' }),
    ];
    expect(
      filterMilestones(edge, { ...defaultFilters(), due: 'soon' }, TODAY).map(
        (m) => m.number,
      ),
    ).toEqual([7, 8]);
  });

  test('no due date', () => {
    expect(nums({ due: 'none' })).toEqual([4, 6]);
  });

  test('one forge', () => {
    expect(nums({ forge: 'forgejo' })).toEqual([6]);
  });

  test('search reads the title, the repository and the description, ignoring case', () => {
    const found = [
      ms({ number: 1, title: 'Road to GA' }),
      ms({ number: 2, repo: 'a/roadmap' }),
      ms({ number: 3, description: 'the Roadmap, in full' }),
      ms({ number: 4 }),
    ];
    const hits = (search: string) =>
      filterMilestones(found, { ...defaultFilters(), search }, TODAY).map(
        (m) => m.number,
      );
    expect(hits(' roadmap ')).toEqual([2, 3]);
    expect(hits('ROAD')).toEqual([1, 2, 3]);
  });
});

describe('counts on the pills', () => {
  const list = [
    ms({ number: 1, dueOn: '2026-12-15' }),
    ms({ number: 2, forge: 'forgejo', dueOn: '2026-12-26' }),
    ms({ number: 3, state: 'closed' }),
  ];

  test('each group counts what its pills would show with the other filters kept', () => {
    const counts = countsFor(list, defaultFilters(), TODAY);
    expect(counts.state).toEqual({ open: 2, closed: 1, all: 3 });
    expect(counts.due).toEqual({ any: 2, overdue: 1, soon: 1, none: 0 });
    expect(counts.forge).toEqual({ '': 2, github: 1, forgejo: 1 });
  });

  test('a pick in one group does not shrink that group', () => {
    const counts = countsFor(
      list,
      { ...defaultFilters(), forge: 'github' },
      TODAY,
    );
    expect(counts.forge).toEqual({ '': 2, github: 1, forgejo: 1 });
    expect(counts.state).toEqual({ open: 1, closed: 1, all: 2 });
  });
});

describe('sorting', () => {
  const list = [
    ms({
      number: 1,
      repo: 'b/x',
      dueOn: null,
      openCount: 1,
      closedCount: 1,
      updatedAt: '2026-12-01T00:00:00Z',
    }),
    ms({
      number: 2,
      repo: 'b/x',
      dueOn: '2026-12-30',
      openCount: 9,
      closedCount: 1,
      updatedAt: '2026-12-05T00:00:00Z',
    }),
    ms({
      number: 3,
      repo: 'a/y',
      dueOn: '2026-12-15',
      openCount: 0,
      closedCount: 3,
      updatedAt: '2026-12-03T00:00:00Z',
    }),
  ];
  const order = (by: Parameters<typeof sortMilestones>[1]) =>
    sortMilestones(list, by).map((m) => m.number);

  test('due date: soonest first, none last', () => {
    expect(order('due')).toEqual([3, 2, 1]);
  });
  test('progress: the furthest along first', () => {
    expect(order('progress')).toEqual([3, 1, 2]);
  });
  test('recently updated: newest first', () => {
    expect(order('updated')).toEqual([2, 3, 1]);
  });
  test('repository: by name, then number', () => {
    expect(order('repo')).toEqual([3, 1, 2]);
  });
  test('does not reorder the list it was given', () => {
    order('due');
    expect(list.map((m) => m.number)).toEqual([1, 2, 3]);
  });
});

describe('paging', () => {
  const many = Array.from({ length: 53 }, (_, i) => ms({ number: i + 1 }));
  test('25 to a page, the last one short', () => {
    expect(pageOf(many, 1).rows).toHaveLength(25);
    expect(pageOf(many, 3).rows.map((m) => m.number)).toEqual([51, 52, 53]);
    expect(pageOf(many, 1).pages).toBe(3);
  });
  test('a page past the end shows the last, and none is page 1 of 1', () => {
    expect(pageOf(many, 9).page).toBe(3);
    expect(pageOf([], 1)).toEqual({ rows: [], page: 1, pages: 1 });
  });
});

describe('what a row says', () => {
  test('with everything closed, one count says so', () => {
    expect(progressNote(ms({ openCount: 0, closedCount: 7 }))).toEqual({
      done: true,
      closed: 'All 7 closed',
      open: '',
      percent: 100,
    });
  });
  test('otherwise how many are closed, how many open, and the share', () => {
    expect(progressNote(ms({ openCount: 3, closedCount: 9 }))).toEqual({
      done: false,
      closed: '9 of 12 closed',
      open: '3 open',
      percent: 75,
    });
  });
  test('a milestone with no issues says so, over an empty bar', () => {
    expect(progressNote(ms({ openCount: 0, closedCount: 0 }))).toEqual({
      done: false,
      closed: 'No issues yet',
      open: '',
      percent: 0,
    });
  });
  test('the left edge of a milestone with no issues is its own, not done', () => {
    const none = { openCount: 0, closedCount: 0 };
    expect(edgeOf(ms(none), TODAY)).toBe('empty');
    expect(edgeOf(ms({ ...none, dueOn: '2026-12-15' }), TODAY)).toBe('empty');
    expect(edgeOf(ms({ ...none, state: 'closed' }), TODAY)).toBe('empty');
  });
  test('the left edge: amber when overdue, green when done, else teal', () => {
    expect(edgeOf(ms({ dueOn: '2026-12-15' }), TODAY)).toBe('overdue');
    expect(edgeOf(ms({ openCount: 0 }), TODAY)).toBe('done');
    expect(edgeOf(ms({ dueOn: '2026-12-15', openCount: 0 }), TODAY)).toBe(
      'done',
    );
    expect(edgeOf(ms({ dueOn: '2026-12-26' }), TODAY)).toBe('open');
    expect(edgeOf(ms({ dueOn: TODAY }), TODAY)).toBe('open');
    expect(
      edgeOf(ms({ state: 'closed', openCount: 2, dueOn: '2026-12-15' }), TODAY),
    ).toBe('closed');
  });
});

describe('the empty list', () => {
  test('names what was searched', () => {
    expect(emptyText({ ...defaultFilters(), search: 'roadmap' })).toBe(
      'No open milestone matches “roadmap”.',
    );
  });
  test('names the other filters when nothing was searched', () => {
    expect(emptyText({ ...defaultFilters(), due: 'overdue' })).toBe(
      'No open milestone is overdue.',
    );
    expect(
      emptyText({ ...defaultFilters(), state: 'all', forge: 'forgejo' }),
    ).toBe('No milestone is on forgejo.');
    expect(emptyText(defaultFilters())).toBe('No open milestone.');
  });
});
