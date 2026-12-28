/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import {
  defaultFilters,
  edgeOf,
  emptyText,
  isDefault,
  type ListedMilestone,
  PAGE_SIZE,
  progressNote,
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
