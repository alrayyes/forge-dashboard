// What the shared bar's choices and quick pills are worked out from (#6977).
import type { FilterableItem } from '#lib/data/filterable-item.js';
import {
  effectivePill,
  PILL_GROUP_NAMES,
  type PillGroup,
} from '#lib/data/pill-groups.js';
import type { SharedFilterState } from '#lib/data/shared-filter-state.js';
import { optionPool, type PoolKey } from './matching.js';
import { forgeScope } from './offers.js';

export type PoolPage = {
  sharedState: SharedFilterState;
  view: () => string;
  pulls: () => boolean;
  // The lists on screen, and the newest snapshot for before they land.
  onScreen: () => { landed: boolean; items: FilterableItem[] };
  snapshot: () => FilterableItem[];
  // The saved issue rules, less what Settings replaces (#1630).
  withSettings: (extra: Record<string, string>) => Record<string, string>;
};

type Board =
  'apply' | 'applyExceptAutoMerge' | 'applyExceptRefs' | 'applyExceptBlocked';

export function createOptionPools(page: PoolPage) {
  const { sharedState } = page;

  // What the choices come from: the list on screen, not the newest snapshot,
  // which can hold rows the list is still waiting to show (#1427). Before
  // the first list lands the snapshot is all there is; after, an empty list
  // offers nothing (#2196).
  function itemsOnScreen(): FilterableItem[] {
    const shown = page.onScreen();
    return shown.landed ? shown.items : page.snapshot();
  }

  // The pull request rules, less the ones the list being populated ignores.
  function pullRules(board: Board, exceptPill?: PillGroup) {
    return {
      ...sharedState.pr,
      ...(exceptPill && exceptPill !== 'forge' ? { [exceptPill]: '' } : {}),
      ...(board === 'applyExceptAutoMerge' ? { autoMerge: '' } : {}),
      ...(board === 'applyExceptRefs' ? { refs: '' } : {}),
    };
  }

  const issueRules = (board: Board) => ({
    ...page.withSettings(sharedState.issue),
    ...(board === 'applyExceptRefs' ? { refBy: '' } : {}),
    ...(board === 'applyExceptBlocked' ? { blocked: '' } : {}),
  });

  // Leave-one-out narrowing (#550): each shared select's own options come
  // from the pool filtered by every *other* active shared facet, not by
  // excludeKey's own selection, or a selected value could exclude itself
  // from its own option list. excludeKey === "" scopes by all four, which is
  // what the Title datalist wants. The pull request board's own fields narrow
  // every choice list too, bar the one being populated, so a pick never
  // leaves an empty list and no choice names something the list on screen
  // lacks (#1427). The Issues page's default hiding of a bot's housekeeping
  // issue is in, since a repo with nothing else has nothing to show.
  function sharedPoolExcluding(
    excludeKey: PoolKey,
    board: Board = 'apply',
    exceptPill?: PillGroup,
  ): FilterableItem[] {
    // Only this page's own entity: a repo, author or label that exists only
    // on the other page would be an option that matches no row here (#1071).
    const pulls = page.pulls();
    return optionPool(
      itemsOnScreen(),
      pulls,
      sharedState.shared,
      excludeKey,
      pulls ? pullRules(board, exceptPill) : issueRules(board),
    );
  }

  // What each pill group has picked on this page.
  function pillPicks(): Record<PillGroup, string> {
    const picks = {} as Record<PillGroup, string>;
    for (const group of PILL_GROUP_NAMES)
      picks[group] = effectivePill(
        sharedState,
        group,
        page.view() === 'issues',
      );
    return picks;
  }

  // The items a forge pill is worth clicking for (#1427, #4273): see
  // forgeScope for what it leaves in.
  function forgePillPool(): FilterableItem[] {
    const pulls = page.pulls();
    return forgeScope(
      itemsOnScreen(),
      pulls,
      sharedState.shared,
      pulls ? sharedState.pr : page.withSettings(sharedState.issue),
    );
  }

  return { itemsOnScreen, sharedPoolExcluding, pillPicks, forgePillPool };
}
