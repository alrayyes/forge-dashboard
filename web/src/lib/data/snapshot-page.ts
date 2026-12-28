// The page's part of the one snapshot handler (data/dashboard-store.svelte.ts):
// what the dashboard does around the store's writes, in the order the store
// asks. Every effect comes in through `deps`, so this holds the order and the
// rules and none of the page's state.

import { findAction } from '../allowed-actions';
import { settleCancelledIn } from '../cancelled-bot-rebase';
import { firstRefreshPending } from '../first-refresh';
import { liveFacts } from '../forge-starting';
import { forgeLabelOf } from '../forges';
import type { SnapshotPage } from './dashboard-store.svelte';
import { prKey } from './pull-key';
import type {
  DashboardSnapshot,
  Forge,
  IssueItem,
  PullRequestItem,
} from './wire';

type Data = DashboardSnapshot;
type Pull = PullRequestItem;

export type SnapshotPageDeps = {
  kind(): string | null;
  paused(): boolean;
  // The banner for a forge that is down, and the "updating" one in its place.
  updating: { readWorked(): void; showing(): boolean; sync(): void };
  clearError(): void;
  followReadInterval(seconds: Data['readIntervalSeconds']): void;
  registerForgeCapabilities(
    forges: Data['forges'] | Data['connectedForges'],
  ): void;
  refreshForgePills(): void;
  // The toolbar's health, as the page draws it.
  showHealth(forges: Forge[], failure: Data['sharedFailure']): void;
  notify(note: { title: string; message: string; announce: string }): void;
  setFirstRefresh(done: Data['firstRefreshDone']): void;
  rateLimitsRead(): void;
  clearStaleLocksOnSnapshot(): void;
  announceAutoMerged(merged: NonNullable<Data['autoMerged']>): void;
  setNavCounts(
    counts: Data['countsByKind'],
    firstRefreshDone: Data['firstRefreshDone'],
    branches: NonNullable<Data['mainBranches']>['branches'] | undefined,
    keepPageBranches: boolean,
    pulls: Pull[],
  ): void;
  syncQueuedActions(queued: NonNullable<Data['queuedActions']>): void;
  settleQueuedCancels(queuedIds: (string | undefined)[]): void;
  withAutoUpdateChoices(pulls: Pull[], startedSeq?: number): Pull[];
  withAutoMergeChoices(pulls: Pull[], generatedAt: Data['generatedAt']): Pull[];
  offerDrafts(pulls: Pull[], hiddenDrafts: number): void;
  syncDraftsToggle(): void;
  hiddenPulls: { sync(count: number): void };
  // What the store holds once the writes are done.
  store: {
    pulls: Pull[];
    issues: IssueItem[];
    hiddenDrafts: number;
    hiddenPullRequests: number;
  };
  syncServerRequests(pulls: Pull[], startedSeq?: number): Set<string>;
  cancelRenovateRebaseState: Parameters<typeof settleCancelledIn>[0];
  keepOnlyWaits(keys: Set<string>): void;
  followPullChecks(): void;
  evictReruns(): void;
  updateSharedFilterOptions(): void;
  // Called once, before the first draw.
  restoreSharedControls(): void;
  ingestPulls(pulls: Pull[], userAsked: boolean, botChanged: Set<string>): void;
  renderPRBoard(): void;
  keepFocusAcross(draw: () => void): void;
  openAddressed(pulls: Pull[]): void;
  openAddressedIssue(issues: IssueItem[]): void;
  issuesView(): boolean;
  ingestIssues(issues: IssueItem[], userAsked: boolean): void;
  setIssueBoardItems(issues: IssueItem[]): void;
  followIssueDialog(issues: IssueItem[]): void;
  followReadOnlyPull(): void;
  renderBoth(): void;
};

export function createSnapshotPage(
  deps: SnapshotPageDeps,
): SnapshotPage<Forge, Pull, IssueItem, Data> {
  let controlsRestored = false;
  return {
    kind: deps.kind,
    paused: deps.paused,
    accept: () => {
      deps.updating.readWorked();
      if (!deps.updating.showing()) deps.clearError();
    },
    forgesSent(data) {
      deps.followReadInterval(data.readIntervalSeconds);
      // A connected forge's rows can come before its first health entry
      // (#8921), so they are learned from that list too.
      deps.registerForgeCapabilities(data.connectedForges);
      deps.registerForgeCapabilities(data.forges);
      deps.refreshForgePills();
      deps.showHealth(liveFacts(data), data.sharedFailure);
    },
    forgesRead(recovered, data) {
      // A forge that answers again gets its controls back, and one polite
      // line saying so.
      for (const f of recovered) {
        const label = forgeLabelOf(f.forge);
        const message = `${label} is reachable again, actions available`;
        deps.notify({ title: 'Forge', message, announce: message });
      }
      // First, so the banner for a forge that is down waits for the first
      // refresh, and the "updating" one shows in its place (#5739).
      deps.setFirstRefresh(data.firstRefreshDone);
      deps.updating.sync();
      deps.rateLimitsRead();
      // A locked merge or update-branch reason only reflects what the forge
      // said at the last attempt, so it is re-derived from this snapshot
      // instead of latching. One whose cause is still real comes straight
      // back on the next render; one that is resolved doesn't.
      deps.clearStaleLocksOnSnapshot();
      deps.announceAutoMerged(data.autoMerged ?? []);
      // The nav counts both kinds of pull request from the full list.
      deps.setNavCounts(
        data.countsByKind,
        data.firstRefreshDone,
        data.mainBranches?.branches,
        false,
        data.pullRequests ?? [],
      );
    },
    overlay(pulls, data, startedSeq) {
      deps.syncQueuedActions(data.queuedActions ?? []);
      deps.settleQueuedCancels(pulls.map((p) => p.queued?.id));
      return deps.withAutoMergeChoices(
        deps.withAutoUpdateChoices(pulls, startedSeq),
        data.generatedAt,
      );
    },
    counted(pulls) {
      deps.offerDrafts(pulls, deps.store.hiddenDrafts);
      deps.syncDraftsToggle();
      deps.hiddenPulls.sync(deps.store.hiddenPullRequests);
    },
    settle(pulls, startedSeq) {
      // Only a snapshot that shows the request settled ends a queued bot
      // rebase or Update branch, not just any snapshot (#706, #982). Cleared
      // before the row states are consulted, so a resolved row doesn't also
      // hold the board back.
      const botChanged = deps.syncServerRequests(pulls, startedSeq);
      settleCancelledIn(
        deps.cancelRenovateRebaseState,
        pulls,
        (p) => !!findAction(p, 'cancel_renovate_rebase'),
        prKey,
      );
      return botChanged;
    },
    pullsStored() {
      deps.keepOnlyWaits(new Set(deps.store.pulls.map(prKey)));
      deps.followPullChecks();
      deps.evictReruns();
    },
    draw({
      data,
      pulls,
      userAsked,
      botChanged,
      reachabilityChanged,
      issueSettingsChanged,
      pageKeptChanged,
    }) {
      const issues = deps.store.issues;
      deps.updateSharedFilterOptions();
      if (!controlsRestored) {
        controlsRestored = true;
        deps.restoreSharedControls();
      }
      // Compared with what the board shows, then applied, updated in place
      // or held until nothing is disturbed (data/row-holds.ts).
      deps.ingestPulls(pulls, userAsked, botChanged);
      // Rows that didn't change aren't redrawn, but their controls follow
      // whether the forge can be reached (#1199).
      // Nor does a row change when its page is kept up to date, while the
      // header's button and every switch do (#8611).
      if (reachabilityChanged || pageKeptChanged) deps.renderPRBoard();
      if (!firstRefreshPending(data.firstRefreshDone))
        deps.openAddressed(pulls);
      // A bot request changing state (picked up, finished, expired) changes
      // the row's button, pill and line even when the pull request's own
      // data didn't, so the board redraws for it (#707).
      if (botChanged.size > 0) deps.keepFocusAcross(deps.renderPRBoard);
      if (deps.issuesView()) deps.ingestIssues(issues, userAsked);
      else deps.setIssueBoardItems(issues);
      deps.followIssueDialog(issues);
      deps.followReadOnlyPull();
      if (!firstRefreshPending(data.firstRefreshDone))
        deps.openAddressedIssue(issues);
      // The kept rows were filtered under the settings of the last page.
      if (issueSettingsChanged) deps.renderBoth();
    },
  };
}
