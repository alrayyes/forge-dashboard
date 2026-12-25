// The dashboard's data, and the one handler that writes it. A poll answer, a
// forced read and a stream message all arrive here (data/dashboard-feed.ts).
// This is the latest the server said: what the board shows of it, and what
// waits, are data/row-holds.ts, and row actions stay with the page.

import { type RepoRef, repoKey } from '../filters';
import { hasTimestamp } from '../first-refresh';
import { isUnreachable, markFreshRead } from '../forge-starting';
import type { Schema } from './api.js';
import { issuesLanded } from './issues-landed.js';

type ForgeFacts = {
  forge: string;
  reachable?: boolean;
  starting?: boolean;
  freshestReadAt?: string;
};
type PullFacts = { kind?: string };

export type Snapshot<F, P, I> = {
  generatedAt: string;
  recentlyStarted?: boolean;
  sharedFailure?: Schema<'SharedFailure'>;
  forges?: F[];
  pullRequests?: P[];
  issues?: I[];
  repos?: RepoRef[];
  hideDependencyDashboard?: boolean;
  ignoredTitlesSet?: boolean;
  settingsHiddenIssueCount?: number;
  hiddenDraftsByKind?: Partial<Schema<'HiddenDraftsByKind'>>;
  hiddenPullRequests?: number;
  pageAutoUpdate?: Schema<'PageAutoUpdate'>;
};

// What the page does around the writes, in the order it is called. The store
// already holds everything written before the call.
export type SnapshotPage<F, P, I, S extends Snapshot<F, P, I>> = {
  // The kind of pull request this page lists; null for the pull request page,
  // which lists the rest.
  kind(): string | null;
  paused(): boolean;
  // The snapshot is not older than the one in hand, so it counts.
  accept(): void;
  forgesSent(data: S): void;
  // `recovered` answers again after an outage.
  forgesRead(recovered: F[], data: S): void;
  // The rows with the page's own row actions laid over them.
  overlay(pulls: P[], data: S, startedSeq?: number): P[];
  counted(pulls: P[]): void;
  // The rows whose bot request the snapshot moved on.
  settle(pulls: P[], startedSeq?: number): Set<string>;
  pullsStored(): void;
  draw(view: {
    data: S;
    pulls: P[];
    userAsked: boolean;
    botChanged: Set<string>;
    // A forge went down or came back, so unchanged rows need redrawing too.
    reachabilityChanged: boolean;
    // The viewer's issue settings differ from those the rows on screen were
    // drawn under, so rows that didn't change need filtering again.
    issueSettingsChanged: boolean;
    // A page was switched to be kept up to date, or back.
    pageKeptChanged: boolean;
  }): void;
};

export class DashboardStore<F extends ForgeFacts, P extends PullFacts, I> {
  // The newest time a snapshot has carried.
  generatedAt: string | null = null;
  // False while the snapshot's time is the zero time, so no "updated ... ago"
  // is drawn for a moment that never was.
  refreshedKnown = $state(false);
  // The time of the rows on screen. A failed refresh leaves it where it was.
  liveUpdatedAt = $state<string | null>(null);
  #heldUpdatedAt: string | null = null;
  // The same, left out while the newest snapshot has no time of its own.
  get knownUpdatedAt() {
    return this.refreshedKnown ? this.liveUpdatedAt : null;
  }

  forges = $state.raw<F[]>([]);
  // The offline self-hosted runners. Never in a snapshot: the pull request
  // pages ask for them once a row's checks are queued (#8058).
  offlineRunners = $state.raw<Schema<'OfflineRunner'>[]>([]);
  // The pages the server keeps up to date; absent from an older server.
  pageAutoUpdate = $state.raw<Schema<'PageAutoUpdate'>>();
  // The server's word that it restarted in the last few minutes.
  recentlyStarted = $state.raw(false);
  // What every forge failing together says about where the fault is; absent
  // when the server doesn't say.
  sharedFailure = $state.raw<Snapshot<F, P, I>['sharedFailure']>(undefined);
  pulls = $state.raw<P[]>([]);
  issues = $state.raw<I[]>([]);
  repos = $state.raw(new Map<string, RepoRef>());
  // True once a snapshot has said how many rows there are.
  listKnown = $state.raw(false);

  // The viewer's issue settings, which the server applies to what it sends.
  // Unknown until the first snapshot says, so a field the settings replace is
  // never drawn and then taken away.
  issueSettingsKnown = $state(false);
  settingsHideDependencyDashboard = $state(false);
  settingsIgnoreTitles = $state(false);
  settingsHiddenIssues = $state(0);

  hiddenDrafts = $state.raw(0);
  hiddenPullRequests = $state.raw(0);

  // The updates are no longer held: the time follows the newest snapshot.
  resume() {
    if (!this.#heldUpdatedAt) return;
    this.liveUpdatedAt = this.#heldUpdatedAt;
    this.#heldUpdatedAt = null;
  }

  apply<S extends Snapshot<F, P, I>>(
    data: S,
    page: SnapshotPage<F, P, I, S>,
    userAsked = false,
    startedSeq?: number,
  ): boolean {
    // A refresh answer can land after a pushed snapshot that is newer than
    // it, and would put back what the push already moved on from, such as a
    // request drawn as queued again after it expired. An equal time is not
    // older: a cooldown answer repeats the current snapshot.
    if (
      this.generatedAt &&
      Date.parse(data.generatedAt) < Date.parse(this.generatedAt)
    )
      return false;
    page.accept();
    this.#time(data.generatedAt, userAsked, page);

    page.forgesSent(data);
    const { recovered, reachabilityChanged } = this.#takeForges(data);
    page.forgesRead(recovered, data);

    // The snapshot carries the viewer's flags, so no second request decides
    // which fields to draw.
    const issueSettingsChanged =
      this.issueSettingsKnown &&
      (this.settingsHideDependencyDashboard !==
        (data.hideDependencyDashboard === true) ||
        this.settingsIgnoreTitles !== (data.ignoredTitlesSet === true));
    this.settingsHideDependencyDashboard =
      data.hideDependencyDashboard === true;
    this.settingsIgnoreTitles = data.ignoredTitlesSet === true;
    this.issueSettingsKnown = true;
    this.settingsHiddenIssues = data.settingsHiddenIssueCount ?? 0;

    const before = this.pageAutoUpdate;
    this.pageAutoUpdate = data.pageAutoUpdate;
    const pageKeptChanged =
      before?.pullRequests !== data.pageAutoUpdate?.pullRequests ||
      before?.bots !== data.pageAutoUpdate?.bots;

    // Release and dependency pull requests have their own pages; the server
    // says which are which.
    const kind = page.kind();
    const pulls = page.overlay(
      (data.pullRequests || []).filter((p) =>
        kind
          ? p.kind === kind
          : p.kind !== 'release' && p.kind !== 'dependency',
      ),
      data,
      startedSeq,
    );
    // The server counts the drafts of each kind; a page reads the kind it lists.
    this.hiddenDrafts =
      data.hiddenDraftsByKind?.[
        kind === 'release' || kind === 'dependency' ? kind : 'regular'
      ] ?? 0;
    this.hiddenPullRequests = data.hiddenPullRequests ?? 0;
    page.counted(pulls);
    const botChanged = page.settle(pulls, startedSeq);

    this.pulls = pulls;
    page.pullsStored();
    this.issues = data.issues || [];
    issuesLanded(this.issues as never);
    this.listKnown = true;
    this.repos = new Map(
      (data.repos || []).map((r) => [repoKey(r.forge, r.fullName), r]),
    );
    page.draw({
      data,
      pulls,
      userAsked,
      botChanged,
      reachabilityChanged,
      issueSettingsChanged,
      pageKeptChanged,
    });
    return true;
  }

  // The zero time a snapshot carries before the first refresh is no moment:
  // the last real one stays.
  #time(at: string, userAsked: boolean, page: { paused(): boolean }) {
    this.refreshedKnown = hasTimestamp(at);
    if (!hasTimestamp(at)) return;
    this.generatedAt = at;
    // While updates are held the time stays with the rows on screen, and
    // resume moves it to the newest snapshot.
    if (this.liveUpdatedAt && page.paused() && !userAsked)
      this.#heldUpdatedAt = at;
    else {
      this.liveUpdatedAt = at;
      this.#heldUpdatedAt = null;
    }
  }

  #takeForges(data: {
    generatedAt: string;
    forges?: F[];
    recentlyStarted?: boolean;
    sharedFailure?: Snapshot<F, P, I>['sharedFailure'];
  }) {
    const wasUnreachable = new Set(
      this.forges.filter((f) => isUnreachable(f)).map((f) => f.forge),
    );
    // Starting up is locked like an outage, but nothing was lost, so coming
    // out of it is not news.
    const wasStarting = new Set(
      this.forges.filter((f) => f.starting).map((f) => f.forge),
    );
    // Freshness is read here, once per snapshot, from the snapshot's own time.
    this.forges = (data.forges || []).map((f) =>
      markFreshRead(f, data.generatedAt),
    );
    this.recentlyStarted = data.recentlyStarted === true;
    this.sharedFailure = data.sharedFailure;
    return {
      recovered: this.forges.filter(
        (f) =>
          !isUnreachable(f) &&
          wasUnreachable.has(f.forge) &&
          !wasStarting.has(f.forge),
      ),
      reachabilityChanged: this.forges.some(
        (f) =>
          wasUnreachable.has(f.forge) !== isUnreachable(f) ||
          // Starting up and then an outage are both unreachable, but the
          // lock reason on the controls differs.
          (wasStarting.has(f.forge) && !f.starting),
      ),
    };
  }
}
