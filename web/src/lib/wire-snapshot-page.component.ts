import { afterEach, expect, test } from 'vitest';
import { type SnapshotWiring, wireSnapshotPage } from './wire-snapshot-page';

// What the page wires for one snapshot: that the page's own state and the inputs
// made after this is called are read when used, and that the properties read at
// construction are read once, as the inline inputs were. Moved out of
// Dashboard.svelte's startDashboard (#6994).

type Calls = Record<string, unknown[][]>;

function setup(seed?: (calls: Calls) => void) {
  const calls: Calls = {};
  const rec =
    (name: string, answer?: unknown) =>
    (...args: unknown[]) => {
      calls[name] = [...(calls[name] ?? []), args];
      return answer;
    };
  const s = {
    kind: null as string | null,
    paused: false,
    issues: false,
    button: document.createElement('button'),
    notify: rec('notify'),
  };
  seed?.(calls);
  const page = {
    kind: () => s.kind,
    paused: () => s.paused,
    issuesView: () => s.issues,
    refreshForgePills: rec('refreshForgePills'),
    showHealth: rec('showHealth'),
    dashboard: {
      pulls: [],
      issues: [{ id: 1 }],
      hiddenDrafts: 0,
      hiddenPullRequests: 4,
    },
    updating: {
      readWorked: rec('readWorked'),
      showing: () => false,
      sync: rec('sync'),
    },
    reads: {
      feed: { followReadInterval: rec('followReadInterval') },
      get draftsButton() {
        return s.button;
      },
      syncDraftsToggle: rec('syncDraftsToggle'),
    },
    feedback: {
      get notify() {
        return s.notify;
      },
    },
    locks: { clearStaleLocksOnSnapshot: rec('clearStale') },
    queuedCancel: { settle: rec('settle') },
    autoUpdate: { withChoices: rec('withAutoUpdate') },
    autoMergeChoice: { withChoices: rec('withAutoMerge') },
    hiddenPulls: { sync: rec('hiddenSync') },
    serverRequests: { sync: rec('syncServerRequests') },
    waits: { keepOnly: rec('keepOnly') },
    pullChecks: { follow: rec('follow') },
    reruns: { evict: rec('evict') },
    sharedControls: { restoreFromSnapshot: rec('restore') },
    prRows: { ingest: rec('ingestPulls') },
    issueRows: { ingest: rec('ingestIssues') },
    issueBoard: { setItems: rec('setItems') },
    following: {
      openAddressed: rec('openAddressed'),
      openAddressedIssue: rec('openAddressedIssue'),
    },
    clearError: rec('clearError'),
    rateLimitsRead: rec('rateLimitsRead'),
    syncQueuedActions: rec('syncQueuedActions'),
    cancelRenovateRebaseState: {},
    updateSharedFilterOptions: rec('updateOptions'),
    renderPRBoard: rec('renderPRBoard'),
    keepFocusAcross: rec('keepFocusAcross'),
    followIssueDialog: rec('followIssueDialog'),
    followReadOnlyPull: rec('followReadOnlyPull'),
    renderBoth: rec('renderBoth'),
  } as unknown as SnapshotWiring;
  const snapshotPage = wireSnapshotPage(page);
  return { s, calls, page, snapshotPage };
}

afterEach(() => localStorage.clear());

test('the page state is read when a snapshot is applied', () => {
  const { s, snapshotPage } = setup();
  expect(snapshotPage.kind()).toBe(null);
  expect(snapshotPage.paused()).toBe(false);
  s.kind = 'release';
  s.paused = true;
  expect(snapshotPage.kind()).toBe('release');
  expect(snapshotPage.paused()).toBe(true);
});

test('the forges a snapshot sent reach the page', () => {
  const { calls, snapshotPage } = setup();
  snapshotPage.forgesSent({
    readIntervalSeconds: 30,
    forges: [],
    sharedFailure: undefined,
  } as never);
  expect(calls.followReadInterval).toEqual([[30]]);
  expect(calls.refreshForgePills).toHaveLength(1);
  expect(calls.showHealth).toHaveLength(1);
});

test('the Show drafts button is the one the reads hold when the drafts are offered', () => {
  const { s, snapshotPage, calls } = setup();
  const first = s.button;
  const later = document.createElement('button');
  s.button = later;
  snapshotPage.counted([{ draft: true }] as never);
  expect(later.dataset.noMatch).toBeUndefined();
  expect(first.dataset.noMatch).toBeUndefined();
  snapshotPage.counted([] as never);
  expect(later.dataset.noMatch).toBe('true');
  expect(first.dataset.noMatch).toBeUndefined();
  expect(calls.syncDraftsToggle).toHaveLength(2);
  expect(calls.hiddenSync).toEqual([[4], [4]]);
});

const merged = (mergedAt: string) => ({
  forge: 'github',
  fullName: 'a/b',
  number: 1,
  mergedAt,
  message: 'a/b#1 merged',
});

test('an auto-merge is said through the notify the feedback holds then', () => {
  const { s, snapshotPage } = setup();
  const said: unknown[] = [];
  s.notify = (note: unknown) => said.push(note);
  snapshotPage.forgesRead([], {
    firstRefreshDone: true,
    autoMerged: [merged('t1')],
  } as never);
  expect(said).toEqual([
    { title: 'Auto-merge', message: 'a/b#1 merged', announce: 'a/b#1 merged' },
  ]);
});

test('what was said before is read when this is called, not on the first snapshot', () => {
  localStorage.setItem(
    'forge-dashboard.auto-merged-seen',
    JSON.stringify(['github/a/b#1@t2']),
  );
  const { s, snapshotPage } = setup();
  const said: unknown[] = [];
  s.notify = (note: unknown) => said.push(note);
  snapshotPage.forgesRead([], {
    firstRefreshDone: true,
    autoMerged: [merged('t2')],
  } as never);
  expect(said).toEqual([]);
});

test('the issue board is fed by the view the page is on when a snapshot is drawn', () => {
  const { s, calls, snapshotPage } = setup();
  const draw = () =>
    snapshotPage.draw({
      data: { firstRefreshDone: true },
      pulls: [],
      userAsked: false,
      botChanged: new Set(),
      reachabilityChanged: false,
      issueSettingsChanged: false,
    } as never);
  draw();
  expect(calls.setItems).toHaveLength(1);
  expect(calls.ingestIssues).toBeUndefined();
  s.issues = true;
  draw();
  expect(calls.ingestIssues).toHaveLength(1);
  expect(calls.setItems).toHaveLength(1);
  expect(calls.restore).toHaveLength(1);
});
