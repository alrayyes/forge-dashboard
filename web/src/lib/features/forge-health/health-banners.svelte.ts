// What the earlier-data notice and the unreachable, rate limit and error
// banners are told, and when (#6991). HealthBanners holds what the markup
// draws; createBannerDraws fills it from what the page lends it.

import type { ActionState } from '../../data/wire.js';
import { earlierForges } from '../../earlier-data.js';
import { healthFacts } from '../../forge-starting.js';
import { forgesNotAsked } from '../../service-status.svelte.js';
import type { BannerError } from './error-banner.js';
import { type NoticeForge, noticeForges } from './notice-forges.js';
import {
  computeRateLimitAlerts,
  type RateLimitAlert,
} from './rate-limit-banner.js';
import { createRateLimitReset } from './rate-limit-reset.js';
import {
  type DownForge,
  downForges,
  type SharedFailure,
} from './unreachable-banner.js';

export class HealthBanners {
  // The forges the unreachable banner names, and whether rows of one of them
  // are marked as earlier data.
  down = $state.raw<DownForge[]>([]);
  shared = $state.raw<SharedFailure | undefined>(undefined);
  earlier = $state(false);
  refused = $state(false);
  // The forges the earlier-data notice names: those the banner doesn't.
  notice = $state.raw<NoticeForge[]>([]);
  // What the rate limit banner says.
  rateLimits = $state.raw<RateLimitAlert[]>([]);
  // What the error banner says, if anything.
  error = $state.raw<BannerError | null>(null);
}

// One forge as each of the three readers needs it.
type Forge = Parameters<typeof downForges>[0][number] &
  Parameters<typeof computeRateLimitAlerts>[0][number] &
  Parameters<typeof earlierForges>[1][number];

export function createBannerDraws(
  banners: HealthBanners,
  page: {
    // What the server said last.
    said: {
      readonly forges: readonly Forge[];
      readonly generatedAt: string | null | undefined;
      readonly sharedFailure?: SharedFailure;
      readonly recentlyStarted?: boolean;
    };
    firstRefreshDone: () => boolean | undefined;
    // The issues page loads pull requests too, and lists none of them.
    listsPulls: () => boolean;
    // All the loaded pull requests, not only the drawn rows.
    pulls: () => Parameters<typeof earlierForges>[0];
    // Draws what has changed at once: the page reads straight after.
    draw: () => void;
    destroyed: () => boolean;
    // For the automatic re-enable at a rate limit's reset.
    lockStates: () => Record<string, ActionState>[];
    redrawRows: () => void;
    read: () => Promise<unknown>;
    resetDone: () => void;
  },
) {
  // The alerts as last computed: the unreachable banner leaves out a forge
  // that is read-only for its limit.
  let alerts: RateLimitAlert[] = [];

  // Says once, above the list, what the marked rows are (#5127). The
  // unreachable banner already names a forge that is down, so it takes one
  // line more; a forge it doesn't cover, such as one still starting up, gets
  // a notice of its own. Both follow the loaded pull requests and the
  // current health, not the rows drawn, and neither holds anything
  // focusable, so removing them moves no focus.
  function renderEarlierData() {
    if (!page.listsPulls()) return;
    const asked = healthFacts(page.said.forges, page.said.generatedAt);
    const kinds = earlierForges(page.pulls(), asked);
    const inBanner = banners.down.map((f) => f.forge);
    const named = noticeForges(
      kinds.filter((kind) => inBanner.includes(kind)),
      asked,
    );
    banners.earlier = named.length > 0;
    banners.refused = noticeForges(kinds, asked).some((f) => f.refused);
    // A new list each time, so the notice's age counts.
    banners.notice = noticeForges(
      kinds.filter((kind) => !inBanner.includes(kind)),
      asked,
    );
    page.draw();
  }

  // A forge held back by its rate limit has that banner instead.
  function renderUnreachableBanner() {
    // A new list each time, so the banner's age counts.
    banners.shared = page.said.sharedFailure;
    // Until the first refresh has finished no forge has been asked, so none
    // is down yet, and the "updating" banner is the one that speaks (#5739).
    banners.down = forgesNotAsked(page.firstRefreshDone())
      ? []
      : downForges(page.said.forges, {
          recentlyStarted: page.said.recentlyStarted,
          readOnly: new Set(
            alerts.filter((a) => a.kind === 'readonly').map((a) => a.label),
          ),
        });
    page.draw();
  }

  function renderRateLimitBanner() {
    renderUnreachableBanner();
    // After it, whatever it did: a held board draws no rows, and a forge
    // that answers again must stop being named all the same.
    renderEarlierData();
    // A new list each time, so the countdown counts.
    banners.rateLimits = [...alerts];
    page.draw();
  }

  // Automatic re-enable at the reset time (#732).
  const reset = createRateLimitReset({
    forges: () => page.said.forges,
    lockStates: page.lockStates,
    redraw: (next) => {
      alerts = next;
      renderRateLimitBanner();
      page.redrawRows();
    },
    read: page.read,
    done: page.resetDone,
  });

  return {
    renderEarlierData,
    renderUnreachableBanner,
    renderRateLimitBanner,
    // A snapshot's forges have been read.
    rateLimitsRead() {
      alerts = computeRateLimitAlerts(page.said.forges);
      renderRateLimitBanner();
      reset.schedule();
    },
    // A new object each time, so the banner is drawn anew and said again.
    showError(message: string, onRetry?: () => void) {
      if (page.destroyed()) return;
      banners.error = { message, onretry: onRetry };
      page.draw();
    },
    clearError() {
      if (banners.error === null) return;
      banners.error = null;
      page.draw();
    },
    stop: () => reset.stop(),
  };
}
