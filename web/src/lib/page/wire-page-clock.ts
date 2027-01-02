// What the page does on its own clock and on outside news: the status
// resource's answers, the once-a-second redraws and a changed time zone. Each
// returns what ends it, and the page ends them in its own teardown order.
// Dashboard.svelte passes in what is made around it. Moved out of startDashboard
// (#6994).

import type { DashboardStore } from '#lib/data/dashboard-store.svelte.js';
import { onServiceStatus } from '#lib/data/service-status.svelte.js';
import type { Forge, IssueItem, PullRequestItem } from '#lib/data/wire.js';
import { refreshResetTexts } from '#lib/features/queue/index.js';
import * as pageSubscriptions from '#lib/page/page-subscriptions.js';
import { onTimezoneChange } from '#lib/time.svelte.js';

export type PageClockPage = {
  dashboard: DashboardStore<Forge, PullRequestItem, IssueItem>;
  updating: { sync: () => void };
  feedbackUI: { tick: () => void };
  renderEarlierData: () => void;
  renderPRBoard: () => void;
};

export function wirePageClock(page: PageClockPage) {
  // The status resource names the phase, so Starting up shows at once.
  const stopServiceStatus = onServiceStatus(() => page.updating.sync());

  const stopTick = pageSubscriptions.everySecond([
    () => page.feedbackUI.tick(),
    () => refreshResetTexts(document),
    // The earlier-data notice's age counts.
    page.renderEarlierData,
  ]);

  const stopTimezone = pageSubscriptions.redrawOnTimezoneChange({
    subscribe: onTimezoneChange,
    generatedAt: () => page.dashboard.generatedAt,
    renderBanner: page.renderEarlierData,
    renderBoard: page.renderPRBoard,
  });

  return { stopServiceStatus, stopTick, stopTimezone };
}
