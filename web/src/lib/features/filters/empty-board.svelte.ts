// The message over a pull request or issue list the filters emptied (#6126),
// kept apart from Dashboard.svelte (#5182): whether each list is empty, what
// is set, and the props EmptyResults draws from them.

import type { FilterChip } from './active-filters.js';
import {
  causesFromChips,
  type EmptyCause,
  type EmptyView,
  emptyView,
} from './empty-results.js';
import type { PillGroup } from './pill-groups.js';

type View = 'pulls' | 'bots' | 'releases' | 'issues';
type Kind = 'pr' | 'issue';

const NOUN: Record<string, string> = {
  issues: 'issues',
  releases: 'release pull requests',
  bots: 'bot pull requests',
};

// The group's All pill, where a reset leaves focus. Where the pills are in the
// closed Filters sheet it is the button that opens it.
export function allPill(group: PillGroup): HTMLElement | null {
  const pill = document.querySelector<HTMLElement>(
    `[data-group="${group}"] .quick-pill[data-pill="all"]`,
  );
  return pill && pill.getClientRects().length > 0
    ? pill
    : document.getElementById('filters-button');
}

// What emptied a list can be any filter set, the title box included.
export function pageCauses(chips: FilterChip[], title?: string): EmptyCause[] {
  const causes = causesFromChips(chips, allPill);
  if (title)
    causes.push({
      label: `Title "${title}"`,
      reset: 'Clear title search',
      clear: () => document.getElementById('title-filter-clear')?.click(),
      focus: () => document.getElementById('title-filter'),
    });
  return causes;
}

export function createEmptyBoard() {
  let causes = $state.raw<EmptyCause[]>([]);
  const empty = $state({ pr: false, issue: false });
  const key = (list: EmptyCause[]) => list.map((c) => c.label).join('|');
  return {
    // Whether a list has rows the filters leave out and none to show.
    set(kind: Kind, value: boolean) {
      empty[kind] = value;
    },
    // Read again on each render, so a changed title is named.
    draw(chips: FilterChip[], title?: string) {
      const next = pageCauses(chips, title);
      if (key(next) !== key(causes)) causes = next;
    },
    props(
      kind: Kind,
      view: View,
    ): {
      id: string;
      empty: boolean;
      view: EmptyView;
    } {
      return {
        id: `${kind}-no-results`,
        empty: empty[kind],
        view: emptyView(NOUN[view] ?? 'pull requests', causes),
      };
    },
  };
}
