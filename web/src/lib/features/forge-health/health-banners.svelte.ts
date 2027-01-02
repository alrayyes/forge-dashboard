// What the earlier-data notice and the error banner are told, and when
// (#6991). HealthBanners holds what the markup draws; createBannerDraws fills
// it from what the page lends it.

import { earlierForges } from '../../data/earlier-data.js';
import { healthFacts } from '../../data/forge-starting.js';
import type { ActionState } from '../../data/wire.js';
import type { BannerError } from './error-banner.js';
import { type NoticeForge, noticeForges } from './notice-forges.js';
import type { computeRateLimitAlerts } from './rate-limit-banner.js';
import { createRateLimitReset } from './rate-limit-reset.js';

export class HealthBanners {
  // The forges the earlier-data notice names: those with rows marked as
  // earlier data.
  notice = $state.raw<NoticeForge[]>([]);
  // What the error banner says, if anything.
  error = $state.raw<BannerError | null>(null);
}

// One forge as each of the readers needs it.
type Forge = Parameters<typeof computeRateLimitAlerts>[0][number] &
  Parameters<typeof earlierForges>[1][number];

export function createBannerDraws(
  banners: HealthBanners,
  page: {
    // What the server said last.
    said: {
      readonly forges: readonly Forge[];
      readonly generatedAt: string | null | undefined;
    };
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
  // Says once, above the list, what the marked rows are (#5127). It follows
  // the loaded pull requests and the current health, not the rows drawn, and
  // holds nothing focusable, so removing it moves no focus.
  function renderEarlierData() {
    if (!page.listsPulls()) return;
    const asked = healthFacts(page.said.forges, page.said.generatedAt);
    const kinds = earlierForges(page.pulls(), asked);
    banners.notice = noticeForges(kinds, asked);
    page.draw();
  }

  // Automatic re-enable at the reset time (#732).
  const reset = createRateLimitReset({
    forges: () => page.said.forges,
    lockStates: page.lockStates,
    redraw: () => {
      renderEarlierData();
      page.redrawRows();
    },
    read: page.read,
    done: page.resetDone,
  });

  return {
    renderEarlierData,
    // A snapshot's forges have been read.
    rateLimitsRead() {
      renderEarlierData();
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
