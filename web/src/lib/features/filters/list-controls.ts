import { repoKey } from '../../data/repo-ref.js';
import {
  dateFilterOffered,
  groupChoices,
  groupOffered,
  milestoneGroupOffered,
  sortChoices,
  sortOffered,
} from './offers.js';

// The sort and grouping selects, and the Created and Updated filters, are
// drawn only while they have something to offer over the rows in view (#4680).
// A set date filter stays so it can be undone, and a chosen sort or grouping
// is kept for when the select is back. Focus a control held moves to one still
// drawn, through `focusFilterBar`.
export function drawListControls(
  doc: Document,
  input: {
    rows: number;
    visibleRows: { forge: string; repo: string; milestone?: unknown }[];
    /** Whether the page lists pull requests. */
    pulls: boolean;
    saved: { sort: string; group: string };
    focusFilterBar: (from: Element) => void;
  },
): void {
  const { rows, visibleRows, saved } = input;
  const choices = groupChoices(visibleRows);
  const repos = new Set(visibleRows.map((r) => repoKey(r.forge, r.repo))).size;
  const sortOptions = sortChoices(repos);
  const showOnly = (select: HTMLSelectElement, offered: boolean) => {
    if (select.hidden === !offered) return;
    const hadFocus = doc.activeElement === select;
    select.hidden = !offered;
    if (hadFocus && !offered) input.focusFilterBar(select);
  };
  const optionsOf = (
    select: HTMLSelectElement,
    allowed: Record<string, boolean>,
    value: string,
  ) => {
    for (const option of select.options) {
      const off = allowed[option.value] === false;
      option.hidden = off;
      option.disabled = off;
    }
    // A saved choice that is not on offer shows as the default.
    select.value = allowed[value] === false ? '' : value;
  };
  const sortSelect = doc.getElementById(
    'pr-sort-select',
  ) as HTMLSelectElement | null;
  if (sortSelect) {
    optionsOf(sortSelect, { repo: sortOptions.repo }, saved.sort);
    showOnly(sortSelect, sortOffered(rows));
  }
  const groupSelect = doc.getElementById(
    'shared-group-select',
  ) as HTMLSelectElement | null;
  if (groupSelect) {
    const byMilestone = !input.pulls && milestoneGroupOffered(visibleRows);
    optionsOf(
      groupSelect,
      { repo: choices.repo, forge: choices.forge, milestone: byMilestone },
      saved.group,
    );
    showOnly(groupSelect, groupOffered(choices) || byMilestone);
  }
  for (const id of ['created-filter', 'updated-filter']) {
    const select = doc.getElementById(id) as HTMLSelectElement | null;
    if (select) showOnly(select, dateFilterOffered(rows, select.value));
  }
}
