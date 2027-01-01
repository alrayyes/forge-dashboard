import { describe, expect, test } from 'bun:test';
import { domSafeId } from '../../data/pull-key.js';
import { linkedPillId } from '../../linked-pull-requests.js';
import type {
  MilestoneIssue,
  MilestoneIssuesReply,
} from '../../milestone-issues.js';
import {
  closedByPill,
  groupOf,
  inProgress,
  linkedFor,
  milestonePart,
  rowKeyOf,
} from './milestone-rows.js';

const issue = (over: Record<string, unknown> = {}) =>
  ({
    forge: 'github',
    repo: 'o/api',
    number: 7,
    state: 'open',
    title: 'Search forgets the filter',
    linked: [],
    closedBy: null,
    ...over,
  }) as unknown as MilestoneIssue;

type Linked = MilestoneIssuesReply['pullRequests'][string];
const pr = (number: number, over: Record<string, unknown> = {}) =>
  ({
    forge: 'github',
    repo: 'o/api',
    number,
    draft: false,
    ci: 'success',
    checks: { passed: 2, running: 0, waiting: 0, failed: 0 },
    awaitingWorkflowApproval: false,
    pageUrl: `/pull-requests.html?pr=${number}`,
    ...over,
  }) as unknown as Linked;

describe('rowKeyOf', () => {
  test('is the key the pull request lists use', () => {
    expect(rowKeyOf(issue())).toBe('github:o/api#7');
  });
});

describe('groupOf', () => {
  test('splits the issues by state, in the order they came', () => {
    const items = [
      issue({ number: 1 }),
      issue({ number: 2, state: 'closed' }),
      issue({ number: 3 }),
    ];
    expect(groupOf(items, 'open').map((i) => i.number)).toEqual([1, 3]);
    expect(groupOf(items, 'closed').map((i) => i.number)).toEqual([2]);
  });
});

describe('linkedFor', () => {
  const map = { 'github:o/api#20': pr(20), 'github:o/api#21': pr(21) };
  test('looks each key up in the reply and groups by relation', () => {
    const got = linkedFor(
      issue({
        linked: [
          { key: 'github:o/api#20', relation: 'closes' },
          { key: 'github:o/api#21', relation: 'references' },
        ],
      }),
      map,
    );
    expect(got.closes.map((p) => p.number)).toEqual([20]);
    expect(got.refs.map((p) => p.number)).toEqual([21]);
    expect(got.mentions).toEqual([]);
  });
  test('a key the reply does not hold is left out', () => {
    const got = linkedFor(
      issue({ linked: [{ key: 'github:o/api#99', relation: 'closes' }] }),
      map,
    );
    expect(got.closes).toEqual([]);
  });
});

describe('closedByPill', () => {
  test('a pull request of the same repository reads as its number', () => {
    const pill = closedByPill(
      { repo: 'o/api', number: 30, url: 'https://forge/pull/30' },
      'o/api',
    );
    expect(pill.href).toBe('https://forge/pull/30');
    expect(pill.newTab).toBe(true);
    expect(pill.word).toBe('Closed by');
    expect(pill.name).toBe('Closed by #30, pull request');
  });
  test('another repository is named', () => {
    const pill = closedByPill(
      { repo: 'o/web', number: 3, url: 'https://forge/pull/3' },
      'o/api',
    );
    expect(pill.name).toBe('Closed by o/web#3, pull request');
    expect(pill.repoRef).toEqual({ repo: 'o/web', number: '#3' });
  });
});

describe('milestonePart', () => {
  const handlers = {
    openIssue: () => {},
    openLinked: () => {},
  };
  test('an open issue draws its linked pull requests, no tag', () => {
    const part = milestonePart(
      issue({ linked: [{ key: 'github:o/api#20', relation: 'closes' }] }),
      { 'github:o/api#20': pr(20) },
      { forge: false, repo: true },
      handlers,
    );
    expect(part.row.closed).toBe(false);
    expect(part.row.keyAttr).toBe('data-milestone-issue-key');
    expect(part.row.fields.milestone).toBe(false);
    expect(part.row.pills.flatMap((p) => p.items)).toHaveLength(1);
    expect(part.row.closedBy).toBeUndefined();
  });
  test('a one-repository milestone drops the repository name, and a row says its state', () => {
    const one = milestonePart(
      issue(),
      {},
      { forge: false, repo: false },
      handlers,
    );
    expect(one.row.fields.repo).toBe(false);
    expect(one.row.state).toBe('open');
    const many = milestonePart(
      issue(),
      {},
      { forge: false, repo: true },
      handlers,
    );
    expect(many.row.fields.repo).toBe(true);
    const working = milestonePart(
      issue({ linked: [{ key: 'github:o/api#20', relation: 'closes' }] }),
      {},
      { forge: false, repo: true },
      handlers,
    );
    expect(working.row.state).toBe('progress');
    const done = milestonePart(
      issue({ state: 'closed' }),
      {},
      { forge: false, repo: true },
      handlers,
    );
    expect(done.row.state).toBe('closed');
  });
  test('its ids are its own, so the page row for the same issue shares none', () => {
    const item = issue({
      linked: [{ key: 'github:o/api#20', relation: 'closes' }],
    });
    const part = milestonePart(
      item,
      { 'github:o/api#20': pr(20) },
      { forge: false, repo: true },
      handlers,
    );
    const key = rowKeyOf(item);
    expect(part.row.triggerId).not.toBe(`details-trigger-${domSafeId(key)}`);
    expect(part.row.triggerId).toStartWith('milestone-trigger-');
    const row = part.row.pills.find((p) => p.items.length > 0);
    const shown = row?.items[0] as never;
    expect(row?.pill(shown).id).toStartWith('linked-pill-ms-');
    expect(row?.pill(shown).id).not.toBe(linkedPillId(key, shown));
  });
  test('a closed issue draws the closing pill and no pipelines', () => {
    const part = milestonePart(
      issue({
        state: 'closed',
        closedBy: { repo: 'o/api', number: 30, url: 'https://f/30' },
        linked: [{ key: 'github:o/api#20', relation: 'closes' }],
      }),
      { 'github:o/api#20': pr(20) },
      { forge: false, repo: true },
      handlers,
    );
    expect(part.row.closed).toBe(true);
    expect(part.row.closedBy?.href).toBe('https://f/30');
  });
  test('a closed issue the forge did not say the closer of has no pill', () => {
    const part = milestonePart(
      issue({ state: 'closed' }),
      {},
      { forge: false, repo: true },
      handlers,
    );
    expect(part.row.closedBy).toBeUndefined();
  });
});

test('an open issue with a closing or referencing pull request is in progress', () => {
  const of = (state: 'open' | 'closed', ...relations: string[]) =>
    inProgress({
      state,
      linked: relations.map((relation) => ({ key: 'k', relation })),
    } as never);
  expect(of('open', 'closes')).toBe(true);
  expect(of('open', 'mentions', 'references')).toBe(true);
  expect(of('open', 'mentions')).toBe(false);
  expect(of('open')).toBe(false);
  expect(of('closed', 'closes')).toBe(false);
});
