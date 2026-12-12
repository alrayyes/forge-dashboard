// Show row (#723): make a row reachable. A row hidden by filters has exactly
// those filters cleared, and a row on another page gets that page. Says what it
// did so the feedback line can announce it.
import type { Board } from '#lib/data/wire.js';
import type { RevealOutcome } from '#lib/feedback-ui.js';
import { clearFilterFor } from '#lib/filter-wiring.js';
import * as Filters from '#lib/filters.js';
import { type PickKey, savePick } from '#lib/shared-picks.js';

export type RevealPage = {
  sharedState: ReturnType<typeof Filters.loadState>;
  view: () => string;
  board: () => Board;
  // Every filter control, to empty the ones that were cleared.
  controls: string;
  // The page's quick filters, brought in line before the controls are emptied,
  // then its option lists and boards after.
  syncPills: () => void;
  redraw: () => void;
};

const PICKS = ['label', 'repo', 'author', 'milestone'];
// The pull-request filters are kept apart from the shared ones.
const PR_KEYS = ['status', 'ci', 'merge', 'review', 'autoMerge', 'refs'];

export function createRevealRow(page: RevealPage) {
  const { sharedState } = page;

  function clear(filter: string) {
    // A pick control is cleared through the pick itself, so its ticks go with
    // it whether or not the page is still reconciling.
    if (PICKS.includes(filter)) savePick(sharedState, filter as PickKey, []);
    else
      clearFilterFor(
        sharedState,
        PR_KEYS.includes(filter) ? 'pr' : 'shared',
        filter,
      );
  }

  function emptyControls(failing: string[]) {
    for (const c of document.querySelectorAll<
      HTMLInputElement | HTMLSelectElement
    >(page.controls)) {
      const radio = c instanceof HTMLInputElement && c.type === 'radio';
      if (!radio && failing.includes(c.dataset.col ?? '')) c.value = '';
    }
  }

  return function revealRow(key: string): RevealOutcome {
    if (page.view() !== 'pulls') return { kind: 'unavailable' };
    const item = page.board().find(key);
    if (!item) return { kind: 'gone' };
    const failing = Filters.failingFilters(
      item,
      true,
      sharedState.shared,
      sharedState.pr,
    );
    for (const filter of failing) clear(filter);
    if (failing.length > 0) {
      page.syncPills();
      emptyControls(failing);
      page.redraw();
    }
    return {
      kind: 'ready',
      cleared: failing.map((f) => Filters.FILTER_NAMES[f] ?? f),
      page: page.board().showPageOf(key),
    };
  };
}
