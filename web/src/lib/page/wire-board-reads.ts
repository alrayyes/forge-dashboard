// What the page wires for how the board reads: the first read, the poll, the forced
// refreshes and the stream, the drafts choice each read carries, and what a failed
// read does. It joins board-reads, features/forge-health, check-feed and the
// filters, so the wiring sits here. Dashboard.svelte passes in what is made around
// it; what is made after it (the saved filters, the snapshot page) is read when
// used. Moved out of startDashboard (#6994).

import { createBoardReads } from '#lib/board-reads.js';
import { checkFeed, type FeedSource } from '#lib/check-feed.js';
import type { createConnection } from '#lib/data/connection.svelte.js';
import type { DashboardStore } from '#lib/data/dashboard-store.svelte.js';
import { settleFirstRefresh } from '#lib/data/first-refresh.svelte.js';
import { keptSnapshot } from '#lib/data/kept-snapshot.svelte.js';
import { checkServiceStatus } from '#lib/data/service-status.svelte.js';
import { goToSignIn } from '#lib/data/sign-in.js';
import type { createSnapshotPage } from '#lib/data/snapshot-page.js';
import type {
  DashboardSnapshot,
  Forge,
  IssueItem,
  PullRequestItem,
} from '#lib/data/wire.js';
import {
  createReadFailed,
  type createUpdatingBanner,
} from '#lib/features/forge-health/index.js';
import { setDrafts } from '#lib/filter-wiring.js';
import * as Filters from '#lib/filters.js';
import { forgeNotices } from '#lib/forge-notices.svelte.js';
import { releasePackages } from '#lib/release-packages.svelte.js';

export type BoardReadsPage = {
  // Read once, when this is called: the page has made them already.
  dashboard: DashboardStore<Forge, PullRequestItem, IssueItem>;
  connection: ReturnType<typeof createConnection>;
  updating: ReturnType<typeof createUpdatingBanner>;
  // Read when used: the page makes them later.
  sharedState: () => ReturnType<typeof Filters.loadState>;
  snapshotPage: () => ReturnType<typeof createSnapshotPage>;
  keepFocusAcross: (draw: () => void) => void;
  showError: (message: string, retry?: () => void) => void;
};

export function wireBoardReads(page: BoardReadsPage) {
  return createBoardReads<DashboardSnapshot>({
    drafts: {
      chosen: () => page.sharedState().view.drafts === '1',
      choose: (on) => {
        setDrafts(page.sharedState(), on);
        Filters.saveState(page.sharedState());
      },
    },
    hiddenDrafts: () => page.dashboard.hiddenDrafts,
    apply: (data, userAsked, startedSeq) =>
      page.dashboard.apply(data, page.snapshotPage(), userAsked, startedSeq),
    fresh: (data) => keptSnapshot.fresh(data),
    keepFocus: (draw) => page.keepFocusAcross(draw),
    showError: (message) => page.showError(message),
    feed: {
      hasForges: () => page.dashboard.forges.length > 0,
      readFailed: createReadFailed({
        settleFirstRefresh,
        checkServiceStatus,
        updating: () => page.updating,
        showError: (message, retry) => page.showError(message, retry),
      }),
      restarting: (on) => page.updating.restarting(on),
      sessionExpired: goToSignIn,
      ...page.connection.hooks,
      streamUrl: (url) => checkFeed.streamUrl(url),
      attachStream: (s) => {
        checkFeed.attach(s as unknown as FeedSource);
        releasePackages.follow(s);
        forgeNotices.follow(s);
      },
      streamForgotten: (reopen) => checkFeed.onResubscribe(reopen),
    },
  });
}
