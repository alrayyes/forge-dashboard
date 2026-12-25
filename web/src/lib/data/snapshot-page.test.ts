import { describe, expect, test } from 'bun:test';
import { createSnapshotPage, type SnapshotPageDeps } from './snapshot-page';

// Every dependency records its name, so a test reads the order off `calls`.
function page(over: Partial<SnapshotPageDeps> = {}, shown = false) {
  const calls: string[] = [];
  const log = (name: string) => () => {
    calls.push(name);
  };
  const store = {
    pulls: [{ forge: 'github', repo: 'o/r', number: 1 }],
    issues: [],
    hiddenDrafts: 2,
    hiddenPullRequests: 3,
  };
  const deps = {
    kind: () => 'releases',
    paused: () => false,
    updating: {
      readWorked: log('readWorked'),
      showing: () => shown,
      sync: log('updating.sync'),
    },
    clearError: log('clearError'),
    followReadInterval: log('followReadInterval'),
    registerForgeCapabilities: log('registerForgeCapabilities'),
    refreshForgePills: log('refreshForgePills'),
    showHealth: log('showHealth'),
    notify: (n: { message: string }) => calls.push(`notify ${n.message}`),
    setFirstRefresh: log('setFirstRefresh'),
    rateLimitsRead: log('rateLimitsRead'),
    clearStaleLocksOnSnapshot: log('clearStaleLocks'),
    announceAutoMerged: log('announceAutoMerged'),
    setNavCounts: log('setNavCounts'),
    syncQueuedActions: log('syncQueuedActions'),
    settleQueuedCancels: log('settleQueuedCancels'),
    withAutoUpdateChoices: (p: unknown[]) => (calls.push('autoUpdate'), p),
    withAutoMergeChoices: (p: unknown[]) => (calls.push('autoMerge'), p),
    offerDrafts: (_p: unknown, hidden: number) =>
      calls.push(`offerDrafts ${hidden}`),
    syncDraftsToggle: log('syncDraftsToggle'),
    hiddenPulls: { sync: (n: number) => calls.push(`hiddenPulls ${n}`) },
    store,
    syncServerRequests: () => (calls.push('syncServerRequests'), new Set()),
    cancelRenovateRebaseState: {},
    keepOnlyWaits: (k: Set<string>) =>
      calls.push(`keepOnlyWaits ${[...k].join()}`),
    followPullChecks: log('followPullChecks'),
    evictReruns: log('evictReruns'),
    updateSharedFilterOptions: log('updateSharedFilterOptions'),
    restoreSharedControls: log('restoreSharedControls'),
    ingestPulls: log('ingestPulls'),
    renderPRBoard: log('renderPRBoard'),
    keepFocusAcross: (draw: () => void) => (calls.push('keepFocus'), draw()),
    openAddressed: log('openAddressed'),
    openAddressedIssue: log('openAddressedIssue'),
    issuesView: () => false,
    ingestIssues: log('ingestIssues'),
    setIssueBoardItems: log('setIssueBoardItems'),
    followIssueDialog: log('followIssueDialog'),
    followReadOnlyPull: log('followReadOnlyPull'),
    renderBoth: log('renderBoth'),
    ...over,
  } as unknown as SnapshotPageDeps;
  return { calls, page: createSnapshotPage(deps) };
}

const view = (o: Record<string, unknown> = {}) =>
  ({
    data: { firstRefreshDone: true },
    pulls: [],
    userAsked: false,
    botChanged: new Set<string>(),
    reachabilityChanged: false,
    issueSettingsChanged: false,
    pageKeptChanged: false,
    ...o,
  }) as never;

describe('the snapshot page', () => {
  test('a page switched to be kept redraws the rows and their button', () => {
    const { calls, page: p } = page();
    p.draw(view({ pageKeptChanged: true }));
    expect(calls).toContain('renderPRBoard');
  });

  test('an accepted snapshot clears the error unless the banner is showing', () => {
    const a = page();
    a.page.accept();
    expect(a.calls).toEqual(['readWorked', 'clearError']);
    const b = page({}, true);
    b.page.accept();
    expect(b.calls).toEqual(['readWorked']);
  });

  test('a forge that answers again is said once, before the first refresh is recorded', () => {
    const { calls, page: p } = page();
    p.forgesRead(
      [{ forge: 'github' }, { forge: 'forgejo' }] as never,
      {
        firstRefreshDone: true,
      } as never,
    );
    const said = calls.filter((c) => c.startsWith('notify'));
    expect(said).toHaveLength(2);
    expect(said[0]).toContain('is reachable again, actions available');
    expect(calls.indexOf('setFirstRefresh')).toBeGreaterThan(
      calls.lastIndexOf(said[1]),
    );
    expect(calls.slice(-5)).toEqual([
      'updating.sync',
      'rateLimitsRead',
      'clearStaleLocks',
      'announceAutoMerged',
      'setNavCounts',
    ]);
  });

  test('the rows get queued actions, then auto-update, then auto-merge choices', () => {
    const { calls, page: p } = page();
    p.overlay([], { generatedAt: 't' } as never);
    expect(calls).toEqual([
      'syncQueuedActions',
      'settleQueuedCancels',
      'autoUpdate',
      'autoMerge',
    ]);
  });

  test('counting the pulls offers drafts and shows the hidden count', () => {
    const { calls, page: p } = page();
    p.counted([]);
    expect(calls).toEqual([
      'offerDrafts 2',
      'syncDraftsToggle',
      'hiddenPulls 3',
    ]);
  });

  test('storing the pulls keeps waits only for the pulls held', () => {
    const { calls, page: p } = page();
    p.pullsStored();
    expect(calls).toEqual([
      'keepOnlyWaits github:o/r#1',
      'followPullChecks',
      'evictReruns',
    ]);
  });

  test('the shared controls are restored on the first draw only', () => {
    const { calls, page: p } = page();
    p.draw(view());
    p.draw(view());
    expect(calls.filter((c) => c === 'restoreSharedControls')).toHaveLength(1);
    expect(calls.slice(0, 2)).toEqual([
      'updateSharedFilterOptions',
      'restoreSharedControls',
    ]);
  });

  test('a draw redraws the board only when something asks for it', () => {
    const quiet = page();
    quiet.page.draw(view());
    expect(quiet.calls).not.toContain('renderPRBoard');
    expect(quiet.calls).not.toContain('renderBoth');
    const busy = page();
    busy.page.draw(
      view({
        reachabilityChanged: true,
        botChanged: new Set(['x']),
        issueSettingsChanged: true,
      }),
    );
    expect(busy.calls.filter((c) => c === 'renderPRBoard')).toHaveLength(2);
    expect(busy.calls).toContain('renderBoth');
  });

  test('nothing is opened from the address before the first refresh is done', () => {
    const { calls, page: p } = page();
    p.draw(view({ data: { firstRefreshDone: false } }));
    expect(calls).not.toContain('openAddressed');
    expect(calls).not.toContain('openAddressedIssue');
  });

  test('the issues view ingests issues, the other sets the board items', () => {
    const on = page({ issuesView: () => true });
    on.page.draw(view());
    expect(on.calls).toContain('ingestIssues');
    expect(on.calls).not.toContain('setIssueBoardItems');
    const off = page();
    off.page.draw(view());
    expect(off.calls).toContain('setIssueBoardItems');
  });
});
