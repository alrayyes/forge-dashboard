// Repopulating the shared bar's choices and pills from what is on screen
// (#6977).
import { type PickKey, savePick } from '#lib/shared-picks.js';
import { keptRows } from '../../kept-snapshot.js';
import { keepFocusInBar, populateEvery } from './bar-dom.js';
import {
  ageChoices,
  distinctValues,
  offerAutoMerge,
  offerPills,
  offerRefs,
  pickGroup,
  populateDatalist,
  refsKey,
  staleForgePick,
} from './offers.js';
import type { createOptionPools } from './option-pools.js';
import {
  holdStale,
  releaseHeld,
  saveState,
  waitsForRows,
  watchRows,
} from './persistence.js';
import { effectiveForge } from './pill-groups.js';
import type { SharedFilterState } from './shared-filter-state.js';

export type OptionsPage = ReturnType<typeof createOptionPools> & {
  sharedState: SharedFilterState;
  pulls: () => boolean;
  // True until the saved controls have been restored.
  reconciling: () => boolean;
  // The picks held several at a time: sets aside the ones not offered.
  refreshPicks: (holdPicks: boolean) => boolean;
  syncPills: () => void;
  syncBar: () => void;
  // Around a changed pick: both boards go back to their first page, are
  // drawn again, and the control says how many rows are left.
  resetBoards: () => void;
  renderBoards: () => void;
  announcePick: (key: PickKey) => void;
};

export function createSharedOptions(page: OptionsPage) {
  const { sharedState, sharedPoolExcluding } = page;
  // Rows kept from an earlier page can be older than the link that opened
  // this one (#6197), so they don't count.
  watchRows(
    page.sharedState,
    () => !keptRows.painted && page.itemsOnScreen().length > 0,
  );

  // "Group by forge" is a no-op once the Forge filter already narrows every
  // visible row to one forge. Hidden in that case; resets to no grouping if
  // it was the active mode when a forge got picked (#112).
  function updateGroupByOptions() {
    const groupSelect = document.getElementById(
      'shared-group-select',
    ) as HTMLSelectElement | null;
    const forgeOption = groupSelect?.querySelector<HTMLOptionElement>(
      'option[value="forge"]',
    );
    if (!forgeOption) return;
    const active = Boolean(effectiveForge(sharedState.shared.forge));
    forgeOption.hidden = active;
    if (active && sharedState.shared.groupBy === 'forge') {
      sharedState.shared.groupBy = '';
      if (groupSelect) groupSelect.value = '';
    }
  }

  function offerTitles() {
    populateDatalist(
      document.getElementById(
        'shared-title-options',
      ) as HTMLDataListElement | null,
      distinctValues((item) => item.title, sharedPoolExcluding('')),
    );
  }

  // The age ranges something falls in (#1427). A pick left on one that
  // nothing does is held or cleared.
  function offerAges(key: 'created' | 'updated', holdPicks: boolean) {
    const stale = populateEvery(
      `select[data-col="${key}"]`,
      ageChoices(sharedPoolExcluding(key), `${key}At`),
      sharedState.shared[key],
    );
    return () => {
      if (!stale || waitsForRows(sharedState, 'shared', key)) return false;
      if (holdPicks) holdStale(sharedState, 'shared', key);
      else {
        releaseHeld('shared', key);
        sharedState.shared[key] = '';
      }
      return true;
    };
  }

  // A forge pick the hidden Forge filter would leave active is dropped
  // outright: it filters nothing, so there is nothing to hold (#4273).
  function dropStaleForge(scope: ReturnType<OptionsPage['forgePillPool']>) {
    if (waitsForRows(sharedState, 'shared', 'forge')) return false;
    const stale = staleForgePick(
      scope,
      sharedState.shared.forge ?? '',
      sharedState.shared.repo,
    );
    if (stale) {
      sharedState.shared.forge = '';
      page.syncPills();
    }
    return stale;
  }

  // A choice is offered only if clicking it would show something (#1427); the
  // one active stays. Worked out after the stale picks are cleared, since the
  // pools are built from what is left.
  function offerButtons(forge: ReturnType<OptionsPage['forgePillPool']>) {
    const pulls = page.pulls();
    if (pulls)
      offerAutoMerge(
        document.querySelectorAll<HTMLElement>('.am-group'),
        sharedPoolExcluding('', 'applyExceptAutoMerge'),
        sharedState.pr.autoMerge ?? '',
      );
    offerRefs(
      document.querySelectorAll<HTMLElement>('.refs-group'),
      sharedPoolExcluding('', 'applyExceptRefs'),
      pulls,
      pickGroup(sharedState, pulls)[refsKey(pulls)] ?? '',
    );
    offerPills(
      document.querySelectorAll<HTMLElement>('.quick-pill'),
      {
        forge,
        ci: sharedPoolExcluding('', 'apply', 'ci'),
        merge: sharedPoolExcluding('', 'apply', 'merge'),
        review: sharedPoolExcluding('', 'apply', 'review'),
      },
      page.pillPicks(),
      {
        forge: sharedPoolExcluding('forge', 'apply', 'forge'),
        ci: sharedPoolExcluding('', 'apply', 'ci'),
        merge: sharedPoolExcluding('', 'apply', 'merge'),
        review: sharedPoolExcluding('', 'apply', 'review'),
      },
    );
  }

  // Repopulates the shared bar's dynamic controls from the combined,
  // forge-scoped item pool. A filter left pointing at a value that no longer
  // exists gets cleared here too, or it keeps silently filtering out
  // everything (#112). skipTitleSuggestions: set while someone types in the
  // title box, so the suggestion list isn't rebuilt under them (#1427).
  // holdPicks: this is the page reconciling its saved picks with what it
  // offers (the first snapshot, the server's copy), so a pick it does not
  // offer is cleared here only, and stays in the saved copy for the page that
  // does (#1620). A later change that makes a pick stale is the user's own,
  // and clears it for good.
  function updateSharedFilterOptions(
    skipTitleSuggestions = false,
    holdPicks = page.reconciling(),
  ): boolean {
    const stalePicks = page.refreshPicks(holdPicks);
    if (!skipTitleSuggestions) offerTitles();
    const clearCreated = offerAges('created', holdPicks);
    const clearUpdated = offerAges('updated', holdPicks);
    updateGroupByOptions();
    const staleCreated = clearCreated();
    const staleUpdated = clearUpdated();
    const forge = page.forgePillPool();
    const staleForge = dropStaleForge(forge);
    const cleared =
      !holdPicks &&
      [stalePicks, staleCreated, staleUpdated, staleForge].some(Boolean);
    if (cleared) saveState(sharedState);
    // Clearing a pick can hide the group that holds it; focus must not fall
    // to the body (#3669).
    const focused = document.activeElement;
    offerButtons(forge);
    keepFocusInBar(focused);
    page.syncBar();
    return cleared;
  }

  // Sets what a multi-pick filter matches (any of them). A pick in the
  // control, a chip click on either board's rows or a removed filter chip all
  // land here, so they affect the other board too.
  function applyPicks(key: PickKey, next: string[]) {
    savePick(sharedState, key, next);
    page.resetBoards();
    // The other choices narrow against what is picked (#550), and a pick
    // that no longer matches anything is set aside.
    updateSharedFilterOptions();
    saveState(sharedState);
    page.renderBoards();
    page.announcePick(key);
  }

  return { offerTitles, updateSharedFilterOptions, applyPicks };
}
