import { expect, test } from 'vitest';
import { createSnapshotWiring } from './wire-snapshot-adapters';

// What the page hands wireSnapshotPage: what was made before it passes straight
// through, and the page's own state is read when a snapshot is applied. Moved
// out of Dashboard.svelte (#6994).

// The fakes are poked at by name, so they are typed loosely.
// biome-ignore lint/suspicious/noExplicitAny: loose fakes
type Loose = Record<string, any>;

// Each must arrive as the very same value.
const fromNow = [
  'refreshForgePills',
  'showHealth',
  'dashboard',
  'updating',
  'reads',
  'feedback',
  'locks',
  'queuedCancel',
  'autoUpdate',
  'autoMergeChoice',
  'hiddenPulls',
  'serverRequests',
  'waits',
  'pullChecks',
  'reruns',
  'prRows',
  'issueRows',
  'following',
  'clearError',
  'rateLimitsRead',
  'syncQueuedActions',
  'cancelRenovateRebaseState',
  'renderPRBoard',
  'keepFocusAcross',
  'followIssueDialog',
  'followReadOnlyPull',
] as const;
const fromWiring = ['sharedControls', 'updateSharedFilterOptions'] as const;
const fromBoards = ['issueBoard', 'renderBoth'] as const;

function build() {
  const named = (names: readonly string[]) =>
    Object.fromEntries(names.map((name) => [name, { name }]));
  const wiring: Loose = { ...named(fromWiring), boards: named(fromBoards) };
  const now: Loose = named(fromNow);
  let late = { viewKind: 'pr', paused: false, view: 'pulls' };
  const page = createSnapshotWiring(
    wiring as never,
    now as never,
    () => late as never,
  ) as unknown as Loose;
  return {
    page,
    wiring,
    now,
    swapLate: (next: typeof late) => (late = next),
  };
}

test.each(fromNow)('%s reaches the page unchanged', (name) => {
  const t = build();
  expect(t.page[name]).toBe(t.now[name]);
});

test.each(fromWiring)('%s reaches the page from the rows wiring', (name) => {
  const t = build();
  expect(t.page[name]).toBe(t.wiring[name]);
});

test.each(fromBoards)('%s reaches the page from the boards', (name) => {
  const t = build();
  expect(t.page[name]).toBe(t.wiring.boards[name]);
});

test('the page has exactly the fields the snapshot wiring reads', () => {
  const t = build();
  expect(Object.keys(t.page).sort((a, b) => a.localeCompare(b))).toEqual(
    [
      ...fromNow,
      ...fromWiring,
      ...fromBoards,
      'kind',
      'paused',
      'issuesView',
    ].sort((a, b) => a.localeCompare(b)),
  );
});

test('the page state is read when a snapshot is applied', () => {
  const t = build();
  expect(t.page.kind()).toBe('pr');
  expect(t.page.paused()).toBe(false);
  expect(t.page.issuesView()).toBe(false);
  t.swapLate({ viewKind: 'issue', paused: true, view: 'issues' });
  expect(t.page.kind()).toBe('issue');
  expect(t.page.paused()).toBe(true);
  expect(t.page.issuesView()).toBe(true);
});

test.each(['bots', 'releases'])(
  'the %s view is not the issues view',
  (view) => {
    const t = build();
    t.swapLate({ viewKind: 'pr', paused: false, view });
    expect(t.page.issuesView()).toBe(false);
  },
);
