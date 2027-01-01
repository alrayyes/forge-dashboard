import { expect, test } from 'bun:test';
import type { SharedFilterState } from '#lib/data/shared-filter-state.js';
import { activeFilterChips, chipsSignature } from './active-filters.js';

// What the phone's chips say and what each clears (#828).

function draw(
  state: Partial<SharedFilterState>,
  { pullsView = true, drafts = false } = {},
) {
  const cleared: unknown[][] = [];
  const full: SharedFilterState = {
    shared: {},
    pr: {},
    issue: {},
    view: {},
    ...state,
  };
  const chips = activeFilterChips({
    state: full,
    pullsView,
    drafts,
    repoChoices: [
      { value: 'github:Acme/Api', text: 'Acme/Api', group: 'GitHub' },
    ],
    authorChoices: [],
    selectText: (col, value) => `${col}:${value}`,
    clear: {
      pill: (group) => cleared.push(['pill', group]),
      picks: (key, next) => cleared.push(['picks', key, next]),
      select: (col) => cleared.push(['select', col]),
      segment: (group, attr) => cleared.push(['segment', group, attr]),
      drafts: () => cleared.push(['drafts']),
    },
  });
  return { chips, cleared, state: full };
}

test('nothing picked has no chips', () => {
  expect(draw({}).chips).toEqual([]);
});

test('each active filter is a chip, in the bar order', () => {
  const { chips } = draw(
    {
      shared: {
        repo: 'github:acme/api',
        author: 'github:ryan',
        label: 'bug',
        created: 'day',
        updated: 'week',
      },
      pr: { autoMerge: 'on', refs: 'yes' },
    },
    { drafts: true },
  );

  expect(chips.map((c) => c.label)).toEqual([
    'Repo Acme/Api (GitHub)',
    'Author ryan',
    'Label bug',
    'Created created:day',
    'Updated updated:week',
    'Auto-merge on',
    'References an issue',
    'Drafts shown',
  ]);
});

test('a pick the page no longer offers still has a pictured chip', () => {
  const { chips } = draw({ shared: { author: 'github:ryan' } });

  expect(chips[0].choice).toEqual({
    value: 'github:ryan',
    text: 'ryan',
    imageKind: 'avatar',
  });
});

test('the issues page says its own refs and no pull request filters', () => {
  const { chips } = draw(
    { pr: { autoMerge: 'on' }, issue: { refBy: 'no' } },
    { pullsView: false, drafts: true },
  );

  expect(chips.map((c) => c.label)).toEqual(['No referencing pull request']);
});

test('each chip clears only its own filter', () => {
  const { chips, cleared } = draw(
    {
      shared: {
        repo: 'github:acme/api',
        created: 'day',
      },
      pr: { ci: 'failing', autoMerge: 'off' },
    },
    { drafts: true },
  );

  for (const chip of chips) chip.clear();

  expect(cleared).toEqual([
    ['pill', 'ci'],
    ['picks', 'repo', []],
    ['select', 'created'],
    ['segment', 'am-group', 'am'],
    ['drafts'],
  ]);
});

// The labels picked may have changed since the chip was drawn.
test('a label chip drops its label from what is picked when pressed', () => {
  const { chips, cleared, state } = draw({ shared: { label: 'bug' } });
  state.shared.label = ['bug', 'docs'].join('\n');

  chips[0].clear();

  expect(cleared).toEqual([['picks', 'label', ['docs']]]);
});

test('the signature changes with a label or a picture only', () => {
  const chip = { label: 'Repo a', clear: () => {} };
  const pictured = {
    ...chip,
    choice: { value: 'a', text: 'a', imageUrl: 'x' },
  };

  expect(chipsSignature([])).toBe('');
  expect(chipsSignature([chip])).toBe(chipsSignature([{ ...chip }]));
  expect(chipsSignature([pictured])).not.toBe(chipsSignature([chip]));
});

test('each picked milestone is a chip on the Issues page only', () => {
  const state = { shared: { milestone: 't:v1\nnone' } };
  const issues = draw(state, { pullsView: false });
  expect(issues.chips.map((c) => c.label)).toEqual([
    'Milestone v1',
    'Milestone No milestone',
  ]);
  issues.chips[0].clear();
  expect(issues.cleared).toEqual([['picks', 'milestone', ['none']]]);
  expect(draw(state, { pullsView: true }).chips).toEqual([]);
});

test('From outside contributors is a chip on either page that clears its segment', () => {
  for (const pullsView of [true, false]) {
    const { chips, cleared } = draw(
      { shared: { from: 'outside' } },
      { pullsView },
    );
    expect(chips.map((c) => c.label)).toEqual(['From outside contributors']);
    chips[0].clear();
    expect(cleared).toEqual([['segment', 'from-group', 'from']]);
  }
});

test('a Blocked pick is a chip on the Issues page that clears its segment', () => {
  for (const [value, label] of [
    ['can-start', 'Can start'],
    ['blocked', 'Blocked'],
  ]) {
    const { chips, cleared } = draw(
      { issue: { blocked: value } },
      { pullsView: false },
    );
    expect(chips.map((c) => c.label)).toEqual([label]);
    chips[0].clear();
    expect(cleared).toEqual([['segment', 'blocked-group', 'blocked']]);
  }
  expect(draw({ issue: { blocked: 'blocked' } }).chips).toEqual([]);
});
