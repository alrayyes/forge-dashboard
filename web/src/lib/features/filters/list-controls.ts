import { repoKey } from '../../data/repo-ref.js';
import { groupChoices, milestoneGroupOffered, sortChoices } from './offers.js';

// The sort and grouping selects are always drawn (#6171), each option offered
// only where it makes a difference over the rows in view (#4680). The Created
// and Updated filters go while they have no range to list (#8494); focus one
// held moves to a control still drawn, through `focusFilterBar`.
export function drawListControls(
  doc: Document,
  input: {
    visibleRows: { forge: string; repo: string; milestone?: unknown }[];
    /** Whether the page lists pull requests. */
    pulls: boolean;
    saved: { sort: string; group: string };
    focusFilterBar: (from: Element) => void;
  },
): void {
  const { visibleRows, saved } = input;
  const choices = groupChoices(visibleRows);
  const repos = new Set(visibleRows.map((r) => repoKey(r.forge, r.repo))).size;
  const sortOptions = sortChoices(repos);
  const noRows = { short: 'no rows', long: 'No rows in view' };
  const onlyOne = (short: string, what: string) =>
    visibleRows.length
      ? { short: `one ${short}`, long: `Only one ${what} in view` }
      : noRows;
  const showOnly = (select: HTMLSelectElement, offered: boolean) => {
    if (select.hidden === !offered) return;
    const hadFocus = doc.activeElement === select;
    select.hidden = !offered;
    if (hadFocus && !offered) input.focusFilterBar(select);
  };
  // Every option is drawn (#6171). The Repository sort and a grouping that
  // would change nothing are disabled. The option's own words say why, since
  // a title is hover only and a native option can't be pressed; `absent`
  // options belong to another page and stay out.
  const optionsOf = (
    select: HTMLSelectElement,
    allowed: Record<string, boolean>,
    value: string,
    reasons: Record<string, { short: string; long: string }>,
    absent: Record<string, boolean> = {},
  ) => {
    for (const option of select.options) {
      option.dataset.label ??= option.text;
      const label = option.dataset.label;
      if (absent[option.value]) {
        option.hidden = true;
        option.disabled = true;
        continue;
      }
      const off = allowed[option.value] === false;
      option.hidden = false;
      option.disabled = off;
      const reason = off ? reasons[option.value] : undefined;
      option.text = reason ? `${label} (${reason.short})` : label;
      option.title = reason?.long ?? '';
    }
    // A saved choice that is not on offer shows as the default.
    select.value = allowed[value] === false ? '' : value;
  };
  const sortSelect = doc.getElementById(
    'pr-sort-select',
  ) as HTMLSelectElement | null;
  if (sortSelect) {
    optionsOf(sortSelect, { repo: sortOptions.repo }, saved.sort, {
      repo: onlyOne('repo', 'repository'),
    });
    showOnly(sortSelect, true);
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
      {
        repo: onlyOne('repo', 'repository'),
        forge: onlyOne('forge', 'forge'),
        milestone: { short: 'no milestones', long: 'No row is in a milestone' },
      },
      { milestone: input.pulls },
    );
    showOnly(groupSelect, true);
  }
  for (const id of ['created-filter', 'updated-filter']) {
    const select = doc.getElementById(id) as HTMLSelectElement | null;
    // Only the placeholder left: no range to list (#8494).
    if (select) showOnly(select, select.options.length > 1);
  }
}
