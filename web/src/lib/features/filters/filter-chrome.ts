// What is drawn around the lists for the filters that are on: the Clear
// button, the chips, the phone sheet's counts, the empty state and the note
// for saved picks this page does not offer (#828, #1620).

import type { SharedFilterState } from '#lib/data/shared-filter-state.js';
import type { PickKey, SharedPicks } from '#lib/shared-picks.js';
import { createFilterSheet } from '#lib/ui/filter-sheet.js';
import {
  activeFilterChips,
  chipsSignature,
  type FilterChip,
} from './active-filters.js';
import { clearSegment, clearSelect, selectText } from './bar-dom.js';
import { type HeldPick, heldPicks } from './persistence.js';

export type FilterChromePage = {
  sharedState: SharedFilterState;
  pulls: () => boolean;
  drafts: () => boolean;
  picks: Pick<SharedPicks, 'repoChoices' | 'authorChoices'>;
  applyPicks: (key: PickKey, next: string[]) => void;
  draftsButton: HTMLElement | null;
  visibleCount: () => number;
  filtersAreDefault: () => boolean;
  syncBar: () => void;
  drawEmpty: (chips: FilterChip[]) => void;
  // Lets a held pick go, and says which are still held.
  releaseHeld: (pick: HeldPick) => HeldPick[];
  setHeld: (held: HeldPick[]) => void;
  setChips: (chips: FilterChip[]) => void;
};

export function createFilterChrome(page: FilterChromePage) {
  const filterSheet = createFilterSheet();
  let renderedChips = '';

  function filterChips(): FilterChip[] {
    return activeFilterChips({
      state: page.sharedState,
      pullsView: page.pulls(),
      drafts: page.drafts(),
      repoChoices: page.picks.repoChoices,
      authorChoices: page.picks.authorChoices,
      selectText,
      clear: {
        // Through the group's All, so the control's own handler applies it.
        pill: (group) =>
          document
            .querySelector<HTMLButtonElement>(
              `[data-group="${group}"] .quick-pill[data-pill="all"]`,
            )
            ?.click(),
        picks: page.applyPicks,
        select: clearSelect,
        segment: clearSegment,
        drafts: () => page.draftsButton?.click(),
      },
    });
  }

  function renderFilterChrome() {
    // A saved pick this page does not offer is kept for the page that does;
    // say so, with a way to drop it (#1620).
    page.setHeld(heldPicks());
    const chips = filterChips();
    page.drawEmpty(chips);
    filterSheet.render({
      filters: chips.length,
      results: page.visibleCount(),
      unfiltered: page.filtersAreDefault(),
    });

    // Only redrawn when what's shown would change, so a chip the reader
    // is about to tap isn't replaced under their finger by a refresh.
    const signature = chipsSignature(chips);
    if (signature === renderedChips) return;
    renderedChips = signature;
    page.setChips(chips);
  }

  // Called from each board's own render(), on every state change, rather than
  // from each change handler: one place this can go stale.
  function updateClearFiltersButton() {
    const button = document.getElementById(
      'clear-filters-button',
    ) as HTMLButtonElement | null;
    if (button) {
      // Always drawn, so the bar doesn't move (#6171); disabled while
      // nothing this page offers is picked.
      button.disabled = page.filtersAreDefault();
    }
    page.syncBar();
    renderFilterChrome();
  }

  function clearHeldPick(pick: HeldPick) {
    page.setHeld(page.releaseHeld(pick));
    updateClearFiltersButton();
  }

  return {
    updateClearFiltersButton,
    clearHeldPick,
    destroy: filterSheet.destroy,
  };
}
