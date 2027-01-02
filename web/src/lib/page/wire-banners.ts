// What the page wires for the banners above the list: what they are told, the
// re-enable at a rate limit's reset, and the calm "Updating" banner. It joins
// features/forge-health with the store, the locks and the board draw, so the
// wiring sits here. Dashboard.svelte passes in what is made around it; what is
// made after it (the locks and the board draw) is read when used. Moved out of
// startDashboard (#6994).

import type { DashboardStore } from '#lib/data/dashboard-store.svelte.js';
import { firstRefresh } from '#lib/data/first-refresh.svelte.js';
import { servicePhase } from '#lib/data/service-status.svelte.js';
import type { Forge, IssueItem, PullRequestItem } from '#lib/data/wire.js';
import {
  createBannerDraws,
  createUpdatingBanner,
  type HealthBanners,
} from '#lib/features/forge-health/index.js';

type DrawsPage = Parameters<typeof createBannerDraws>[1];

export type BannersPage = {
  // Read once, when this is called: the page has made them already.
  dashboard: DashboardStore<Forge, PullRequestItem, IssueItem>;
  banners: HealthBanners;
  drawNow: () => void;
  destroyed: () => boolean;
  // Read when used: the page makes them later.
  pulls: DrawsPage['pulls'];
  lockStates: DrawsPage['lockStates'];
  redrawRows: () => void;
  read: DrawsPage['read'];
  notify: (notice: {
    title: string;
    message: string;
    announce: string;
  }) => void;
};

export function wireBanners(page: BannersPage) {
  const draws = createBannerDraws(page.banners, {
    said: page.dashboard,
    listsPulls: () => !!document.getElementById('pr-rows'),
    pulls: page.pulls,
    draw: page.drawNow,
    destroyed: page.destroyed,
    lockStates: page.lockStates,
    redrawRows: page.redrawRows,
    read: page.read,
    resetDone: () =>
      page.notify({
        title: 'Rate limit',
        message: 'Rate limit reset, actions available again',
        announce: 'Rate limit reset, actions available again',
      }),
  });
  // Its rows are drawn again when it comes or goes, since their actions are
  // paused while it shows.
  const updating = createUpdatingBanner({
    firstRefreshDone: () => firstRefresh.done,
    phase: servicePhase,
    banner: () => page.banners.error,
    setBanner: (banner) => (page.banners.error = banner),
    redraw: (changed) => {
      if (page.destroyed()) return;
      page.drawNow();
      if (changed) page.redrawRows();
    },
  });
  return { ...draws, updating };
}
