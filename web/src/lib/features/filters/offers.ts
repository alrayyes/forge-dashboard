// What the filter bar offers: the choices each control lists, and which
// controls are worth drawing over the rows in view (#5182).

import type { FilterableItem } from '../../data/filterable-item.js';
import { repoKey } from '../../data/repo-ref.js';
import {
  matchesBlocked,
  matchesFrom,
  matchesQuickFilter,
  matchesRefs,
} from '../../data/row-matching.js';
import { forgeLabelOf } from '../../forges.js';
import { type PickChoice, parsePick } from '../../label-filter.js';
import { setPicked } from '../../pill-radio.js';
import { minutesAgo, optionPool } from './matching.js';
import { effectiveForge, type PillGroup, pillGroupOf } from './pill-groups.js';
import { choiceGroup, sharedChoice } from './shared-choice.js';
import type { SharedFilterState } from './shared-filter-state.js';

// What a filter key is called on the page.
export const FILTER_NAMES: Record<string, string> = {
  forge: 'Forge',
  repo: 'Repo',
  title: 'Title',
  author: 'Author',
  created: 'Created',
  updated: 'Updated',
  label: 'Label',
  milestone: 'Milestone',
  ci: 'CI',
  merge: 'Merge',
  review: 'Review',
  autoMerge: 'Auto-merge',
  refs: 'Referencing issue',
  refBy: 'Referencing pull request',
  from: 'From',
  blocked: 'Blocked',
  hideTitleRegex: 'Hide titles matching',
};

// Distinct, sorted values of getValues(item) across items — what both
// a filter <select>'s options and a filter <input>'s <datalist>
// suggestions are populated from. getValues returns either one value
// or an array of them (label — an item can carry several).
export function distinctValues(
  getValues: (item: FilterableItem) => string | string[] | undefined,
  items: FilterableItem[],
): string[] {
  const seen = new Set<string>();
  for (const item of items) {
    const vs = getValues(item);
    for (const v of Array.isArray(vs) ? vs : [vs]) {
      if (v) seen.add(v);
    }
  }
  return [...seen].sort();
}

export interface Choice {
  value: string;
  label: string;
}

// populateSelect for options whose label isn't their value (the
// age ranges). Same contract: true when previous was stale and got cleared.
export function populateChoices(
  select: HTMLSelectElement | null,
  choices: Choice[],
  previous: string,
): boolean {
  if (!select) return false;
  while (select.options.length > 1) select.remove(1);
  for (const c of choices) {
    const option = document.createElement('option');
    option.value = c.value;
    option.textContent = c.label;
    select.appendChild(option);
  }
  // Saved picks are lowercase (the filter compares lowercase) while the page
  // offers "Ryan" or "Bug" as written, so the pick is found without regard to
  // case and the option keeps its own text (#1620). An exact match wins.
  const lower = (previous || '').toLowerCase();
  const found =
    choices.find((c) => c.value === previous) ??
    choices.find((c) => c.value.toLowerCase() === lower);
  if (found) {
    select.value = found.value;
    return false;
  }
  select.value = '';
  return Boolean(previous);
}

// Rebuilds select's options (after its fixed first "All ..." option,
// written once in the HTML) from values, keeping previous selected if
// it's still among them. Returns true when previous was stale and got
// cleared — the caller's own signal to clear the underlying filter
// state too, not just the visible control, or it keeps silently
// filtering out everything on a value nothing can match, with no
// visible cause.
export function populateSelect(
  select: HTMLSelectElement | null,
  values: string[],
  previous: string,
): boolean {
  return populateChoices(
    select,
    values.map((v) => ({ value: v, label: v })),
    previous,
  );
}

// The one range every item is in, for a date filter with nothing picked. The
// ranges hold one another, so it is shown only where the items are all in just
// one of them.
export function sharedAge(
  items: FilterableItem[],
  field: 'createdAt' | 'updatedAt',
  picked: string,
): string | undefined {
  return sharedRange(items, picked, (item, minutes) => {
    return minutesAgo(item[field]) <= Number(minutes);
  });
}

// The same, for rows that judge a range their own way.
export function sharedRange<T>(
  items: T[],
  picked: string,
  within: (item: T, minutes: string) => boolean,
): string | undefined {
  if (picked) return;
  return sharedChoice(
    Object.fromEntries(
      AGE_RANGES.map((r) => [
        r.value,
        items.filter((item) => within(item, r.value)).length,
      ]),
    ),
    items.length,
  );
}

export const AGE_RANGES: Choice[] = [
  { value: '60', label: '< 1 hour' },
  { value: '1440', label: '< 24 hours' },
  { value: '10080', label: '< 7 days' },
  { value: '43200', label: '< 30 days' },
];

// The Created or Updated ranges some item falls in (#1427). A range counts
// minutes the way matchesFilters does, so at the same instant an offered range
// always matches. Between two snapshots an item can age out of a range it
// was counted in (minutesAgo rounds to the minute); the next snapshot clears
// it. An invalid date gives NaN, which no range counts.
export function ageChoices(
  items: FilterableItem[],
  field: 'createdAt' | 'updatedAt',
): Choice[] {
  return AGE_RANGES.filter((r) =>
    items.some((i) => minutesAgo(i[field]) <= Number(r.value)),
  );
}

// What the date filters list (#8494): the ranges some item falls in, plus the
// pick, so it can be taken off.
export function ageRanges(
  items: FilterableItem[],
  field: 'createdAt' | 'updatedAt',
  picked: string,
): Choice[] {
  const matching = new Set(ageChoices(items, field).map((c) => c.value));
  return AGE_RANGES.filter((r) => matching.has(r.value) || r.value === picked);
}

// The items the Forge filter is judged over: what the title and the repo
// filter leave (and `extra`, the board's own filters). The forge, author, label
// and age picks are left out, since choosing a forge clears the ones that no
// longer match. The one place the Forge filter's scope is decided (#4273).
export function forgeScope(
  items: FilterableItem[],
  isPR: boolean,
  shared: Record<string, string>,
  extra?: Record<string, string>,
): FilterableItem[] {
  return optionPool(
    items,
    isPR,
    { title: shared.title ?? '', repo: shared.repo ?? '' },
    '',
    extra,
  );
}

// The Forge filter is worth showing only while the scope spans several forges.
export function forgeFilterOffered(scope: FilterableItem[]): boolean {
  return new Set(scope.map((item) => item.forge)).size > 1;
}

// A forge pick that the repo filter has just made redundant, so hiding the Forge
// filter would leave it active out of sight. Clearing it is safe: with one forge
// in scope it changes nothing, or it was showing an empty list. Without a repo
// pick the filter stays while a forge is picked (see offerPills), so it can be
// cleared there. An empty scope says nothing yet (no data loaded): clear nothing.
export function staleForgePick(
  scope: FilterableItem[],
  pick: string,
  repoPick: string | undefined,
): boolean {
  return (
    Boolean(pick) &&
    parsePick(repoPick).length > 0 &&
    scope.length > 0 &&
    !forgeFilterOffered(scope)
  );
}

// Which forge pills to draw: one only when some result is on that forge, or it
// is the one picked, so it can be seen and cleared (#1427). "All" always stays,
// and the whole group goes when the forges present are fewer than two, unless
// one is picked (#4273). The pick comes from the saved filter state. A pick for
// a forge the server doesn't list reads as All (effectiveForge) and has no pill
// to draw, so it doesn't hold the group open: the group would show only "All".
export function offerForges(
  present: Set<string>,
  saved: string,
  tracked: Set<string> = present,
): { hidden: boolean; forges: Set<string> } {
  const picked = effectiveForge(saved);
  const forges = new Set(present);
  if (picked) forges.add(picked);
  // Two forges tracked and one left: it is drawn in place of All (#8585).
  const narrowed = present.size === 1 && tracked.size > 1;
  return { hidden: present.size < 2 && !picked && !narrowed, forges };
}

// What a choice that matches nothing says for itself (#6171).
export const NO_MATCH_REASON = 'Nothing matches with the other filters';

// The element every dimmed choice points its aria-describedby at, so a screen
// reader reads the reason when the choice takes focus (#7363, #7341). A title
// alone never reaches touch or keyboard users.
export const NO_MATCH_ID = 'filter-no-match-reason';

export function ensureNoMatchReason(doc: Document | undefined): void {
  if (!doc || doc.getElementById(NO_MATCH_ID)) return;
  const reason = doc.createElement('span');
  reason.id = NO_MATCH_ID;
  reason.className = 'sr-only';
  reason.textContent = NO_MATCH_REASON;
  // Inside the page's landmark: a bare node on <body> is content outside every
  // landmark, which axe's `region` rule flags on each page that dims a choice.
  (doc.querySelector('main') ?? doc.body).append(reason);
}

// A choice that matches nothing is still drawn, dimmed, with its reason as a
// hover title and an accessible description; the picked one is not (#6171).
// It stays pressable, so a status can be picked before its first row arrives
// (#7363). `locks` is for a choice that must not be pressed, Forge: it keeps
// focus but says aria-disabled, and a press shows the reason instead (#7341).
// A title the button already had is put back when it is offered again.
function setOffered(
  button: HTMLElement,
  offered: boolean,
  locks = false,
): void {
  if (!offered) {
    button.dataset.noMatch = 'true';
    button.dataset.offeredTitle ??= button.title;
    button.title = NO_MATCH_REASON;
    button.setAttribute('aria-describedby', NO_MATCH_ID);
    if (locks) button.setAttribute('aria-disabled', 'true');
    ensureNoMatchReason(button.ownerDocument);
    return;
  }
  delete button.dataset.noMatch;
  button.removeAttribute('aria-describedby');
  button.removeAttribute('aria-disabled');
  if (button.dataset.offeredTitle !== undefined) {
    button.title = button.dataset.offeredTitle;
    delete button.dataset.offeredTitle;
  }
}

// Draws a group of choices over `total` rows. With nothing picked and one choice
// holding every row, that choice is shown as selected and "All" gives way to it
// (#8585). The holder remembers it, so whatever redraws the pick later shows
// the same (see shownPick).
function showPicked(
  holder: HTMLElement,
  buttons: [value: string, button: HTMLElement][],
  all: string,
  picked: string,
  counts: Record<string, number>,
  total: number,
): void {
  const group = choiceGroup(picked, all, { ...counts, [all]: total });
  if (group.shared === undefined) delete holder.dataset.shared;
  else holder.dataset.shared = group.shared;
  for (const [value, button] of buttons) {
    if (value === all) button.hidden = group.shared !== undefined;
    setPicked(button, group.pressed(value));
  }
}

// What a drawn group shows as selected: the pick, or with nothing picked the
// value every row shares, where the group was drawn with one.
export function shownPick(
  holder: HTMLElement | null | undefined,
  picked: string,
  all: string,
): string {
  return picked === all ? (holder?.dataset.shared ?? all) : picked;
}

// Every pill is drawn, and every group but Forge: only configuration hides a
// control, so Forge goes when the server has fewer than two forges set up
// (#6171). A forge pill matches the items on that forge, any other pill its own
// rule. A pill that matches every item stays enabled.
// The groups combine (#3734), so each counts the items the other groups leave:
// `pools` has one list per group, built with that group's own pick left out
// since choosing a pill replaces it. The forge pool also leaves out the repo,
// author, label and age picks, which choosing a forge clears. `counts` is the
// pool each pill counts, which defaults to `pools`: the forge pills are enabled
// over that wider scope but count what the list would show, as every group does.
// The bar and the Filters sheet each hold a copy of every group; `active` is
// each group's pick.
export function offerPills(
  pills: Iterable<HTMLElement>,
  pools: Record<PillGroup, FilterableItem[]>,
  active: Record<PillGroup, string>,
  counts: Record<PillGroup, FilterableItem[]> = pools,
): void {
  type Drawn = { group: PillGroup; buttons: [string, HTMLElement][] };
  const groups = new Map<HTMLElement, Drawn>();
  for (const button of pills) {
    const pill = button.dataset.pill ?? '';
    if (!pill) continue;
    const group = groupOfPill(button, pill);
    writePillCount(button, counts[group], pill);
    const holder = holderOfPills(button);
    const entry: Drawn = (holder && groups.get(holder)) || {
      group,
      buttons: [],
    };
    if (holder) groups.set(holder, entry);
    entry.buttons.push([pill, button]);
    if (pill === 'all') continue;
    entry.group = group;
    setOffered(
      button,
      pill === active[group] ||
        pools[group].some((item) => matchesPill(item, pill)),
      group === 'forge',
    );
  }
  for (const [holder, { group, buttons }] of groups) {
    const choices = buttons.filter(([pill]) => pill !== 'all');
    holder.hidden = group === 'forge' && choices.length < 2;
    const pool = counts[group];
    showPicked(
      holder,
      buttons,
      'all',
      active[group],
      Object.fromEntries(
        choices.map(([pill]) => [pill, pillCount(pool, pill)]),
      ),
      pool.length,
    );
  }
}

// The group is the labelled element that holds the pills, so hiding it takes
// its label too.
function holderOfPills(button: HTMLElement): HTMLElement | null {
  return (button.closest?.('[data-group]') ??
    button.parentElement) as HTMLElement | null;
}

// A pill's group. An All pill has none of its own, so it is read from the
// group element around it.
function groupOfPill(button: HTMLElement, pill: string): PillGroup {
  if (pill !== 'all') return pillGroupOf(pill);
  return (button.closest?.('[data-group]')?.getAttribute('data-group') ??
    'forge') as PillGroup;
}

function writePillCount(
  button: HTMLElement,
  pool: FilterableItem[],
  pill: string,
): void {
  const count = button.querySelector?.('.filter-pill-count');
  if (count) count.textContent = String(pillCount(pool, pill));
}

// A forge pill matches the items on that forge, any other pill its own rule.
function matchesPill(item: FilterableItem, pill: string): boolean {
  return pillGroupOf(pill) === 'forge'
    ? item.forge === pill
    : matchesQuickFilter(item, pill);
}

// The number on a pill: what choosing it would list out of the pool its group
// counts. All is the whole pool.
export function pillCount(pool: FilterableItem[], pill: string): number {
  if (pill === 'all') return pool.length;
  return pool.filter((item) => matchesPill(item, pill)).length;
}

// Which page's refs pick counts: a pull request's `refs` or an issue's
// `refBy`. One place, so the segment and Clear filters agree.
export function refsKey(pullsView: boolean): 'refs' | 'refBy' {
  return pullsView ? 'refs' : 'refBy';
}

export function pickGroup(
  state: SharedFilterState,
  pullsView: boolean,
): Record<string, string> {
  return pullsView ? state.pr : state.issue;
}

// A segmented control is always drawn, and so are its choices: one that no
// item in the pool backs is dimmed unless it is the pick (#6171, #7363). `attr`
// names the data attribute on its buttons; `counts` says how many pool items
// back each choice.
function offerSegment(
  groups: Iterable<HTMLElement>,
  attr: string,
  counts: Record<string, number>,
  total: number,
  picked: string,
): void {
  for (const group of groups) {
    const drawn: [string, HTMLElement][] = [];
    for (const value of ['any', ...Object.keys(counts)]) {
      const button = group.querySelector<HTMLElement>(
        `[data-${attr}="${value}"]`,
      );
      if (!button) continue;
      drawn.push([value, button]);
      if (value !== 'any')
        setOffered(button, picked === value || counts[value] > 0);
    }
    showPicked(group, drawn, 'any', picked || 'any', counts, total);
    group.hidden = false;
  }
}

// The auto-merge segment's On and Off (#1455).
export function offerAutoMerge(
  groups: Iterable<HTMLElement>,
  pool: FilterableItem[],
  picked: string,
): void {
  offerSegment(
    groups,
    'am',
    {
      on: pool.filter((i) => i.autoMergeEnabled === true).length,
      off: pool.filter((i) => i.autoMergeEnabled === false).length,
    },
    pool.length,
    picked,
  );
}

// The Show drafts button is always drawn (#6171). It is dimmed, with its
// reason, while there is no draft to show: none in the loaded pull requests and
// none the server left out and counted (#3680). It stays offered while it is on,
// so it can be turned off.
export function offerDrafts(
  button: HTMLElement | null,
  pool: FilterableItem[],
  hiddenDrafts: number,
): void {
  if (!button) return;
  button.hidden = false;
  setOffered(
    button,
    button.getAttribute('aria-pressed') === 'true' ||
      hiddenDrafts > 0 ||
      pool.some((i) => i.draft === true),
  );
}

// The filter bar, and the sort controls in it, only while the page has more
// than one row (#3670). `rows` counts the list before filters, so a filter
// that narrows a longer list keeps the bar. One row keeps the bar when
// `nothingToUndo` is false: a pick may be what hides the others, and Show
// drafts may have rows to reveal, and the bar is where both are changed.
export function offerFilterBar(
  bar: HTMLElement | null,
  rows: number,
  nothingToUndo: boolean,
): void {
  if (!bar) return;
  bar.hidden = !filterBarOffered(rows, nothingToUndo);
}

export function filterBarOffered(
  rows: number,
  nothingToUndo: boolean,
): boolean {
  return rows > 1 || (rows === 1 && !nothingToUndo);
}

// The title search, only while it could narrow something: not over exactly one
// row after the other filters, and never while it holds text, or a query that
// leaves one row would hide the box with the query still in it (#3823).
export function searchOffered(rows: number, text: string): boolean {
  return !(rows === 1 && text === '');
}

// The sort select, only while it could reorder something: not over one row or
// none left by every filter (#3886). The caller hides it, and the chosen sort
// is kept (#4680).
export function sortOffered(rows: number): boolean {
  return rows > 1;
}

// Which sort options say something about the rows in view: Repository needs
// two repos.
export function sortChoices(repos: number): { repo: boolean } {
  return { repo: repos > 1 };
}

// Which grouping options would make more than one group over the rows in
// view. A repo is a forge and a name, so one name on two forges is two repos.
export function groupChoices(rows: { forge: string; repo: string }[]): {
  repo: boolean;
  forge: boolean;
} {
  const repos = new Set(rows.map((r) => repoKey(r.forge, r.repo)));
  const forges = new Set(rows.map((r) => r.forge));
  return { repo: repos.size > 1, forge: forges.size > 1 };
}

// Grouping by milestone says something as soon as one issue is in one, its
// progress if nothing else (#6248).
export function milestoneGroupOffered(
  rows: { milestone?: unknown }[],
): boolean {
  return rows.some((r) => r.milestone);
}

// The saved grouping, while it would make more than one group over these rows,
// or for milestone while any row is in one. Otherwise the list is flat and the
// saved choice waits (#4680).
export function groupingOffered(
  saved: string,
  rows: { forge: string; repo: string; milestone?: unknown }[],
): 'repo' | 'forge' | 'milestone' | '' {
  if (saved === 'milestone') return milestoneGroupOffered(rows) ? saved : '';
  const choices = groupChoices(rows);
  if (saved === 'repo' && choices.repo) return 'repo';
  if (saved === 'forge' && choices.forge) return 'forge';
  return '';
}

// The grouping select, only while one of its options would split the rows. A
// saved grouping is kept and applies again once it does.
export function groupOffered(choices: {
  repo: boolean;
  forge: boolean;
}): boolean {
  return choices.repo || choices.forge;
}

// Created and Updated, only while there are two rows to tell apart, or while
// a value is set, so it can be undone (#4680).
export function dateFilterOffered(rows: number, value: string): boolean {
  return rows > 1 || value !== '';
}

// The refs group's choices, each with how many it would list (#8459, #8489);
// Any is the whole pool.
export function offerRefs(
  groups: Iterable<HTMLElement>,
  pool: FilterableItem[],
  isPR: boolean,
  picked: string,
): void {
  const count = (value: string) =>
    pool.filter((i) => matchesRefs(i, isPR, value)).length;
  const counts = {
    yes: count('yes'),
    closes: count('closes'),
    refs: count('refs'),
    no: count('no'),
  };
  const drawn = [...groups];
  offerSegment(drawn, 'ref', counts, pool.length, picked);
  for (const group of drawn) {
    for (const [value, n] of Object.entries({ any: pool.length, ...counts })) {
      const shown = group
        .querySelector<HTMLElement>(`[data-ref="${value}"]`)
        ?.querySelector?.('.filter-pill-count');
      if (shown) shown.textContent = String(n);
    }
  }
}

// The Blocked segment's Can start and Blocked, on the Issues page (#8047).
export function offerBlocked(
  groups: Iterable<HTMLElement>,
  pool: FilterableItem[],
  picked: string,
): void {
  offerSegment(
    groups,
    'blocked',
    {
      'can-start': pool.filter((i) => matchesBlocked(i, 'can-start')).length,
      blocked: pool.filter((i) => matchesBlocked(i, 'blocked')).length,
    },
    pool.length,
    picked,
  );
}

// The From segment's Outside contributors (#8048).
export function offerFrom(
  groups: Iterable<HTMLElement>,
  pool: FilterableItem[],
  picked: string,
): void {
  offerSegment(
    groups,
    'from',
    { outside: pool.filter((i) => matchesFrom(i, 'outside')).length },
    pool.length,
    picked,
  );
}

// Title is the one column that's genuinely open-ended free text — the
// datalist only adds suggestions from what's on screen, it doesn't
// restrict what can still be typed and substring-matched.
export function populateDatalist(
  datalist: HTMLDataListElement | null,
  values: string[],
): void {
  if (!datalist) return;
  datalist.innerHTML = '';
  for (const v of values) {
    const option = document.createElement('option');
    option.value = v;
    datalist.appendChild(option);
  }
}

// What the Repo filter offers: forge-qualified so one name on two forges is
// two choices, listed under the forge's name only when several forges show,
// each with its logo when it has one.
export function repoChoices(
  items: FilterableItem[],
  logoFor: (repoKey: string) => string | undefined,
): PickChoice[] {
  const forges = new Set(items.map((i) => i.forge));
  const grouped = forges.size > 1;
  const seen = new Set<string>();
  const out: (PickChoice & { forge: string })[] = [];
  for (const item of items) {
    const value = `${item.forge}:${item.repo}`;
    if (seen.has(value)) continue;
    seen.add(value);
    out.push({
      forge: item.forge,
      value,
      text: item.repo,
      group: grouped ? forgeLabelOf(item.forge) : undefined,
      imageUrl: logoFor(value.toLowerCase()) ?? logoFor(value),
      imageKind: 'logo',
    });
  }
  return out.sort(
    (a, b) => a.forge.localeCompare(b.forge) || a.text.localeCompare(b.text),
  );
}

// What the Author filter offers: forge-qualified so one login on two forges
// (two different people) is two choices, each once with the first avatar seen,
// listed under the forge's name only when several forges show.
export function authorChoices(
  items: Pick<FilterableItem, 'forge' | 'author' | 'authorAvatarUrl'>[],
): PickChoice[] {
  const grouped = new Set(items.map((i) => i.forge)).size > 1;
  const byKey = new Map<string, PickChoice>();
  for (const item of items) {
    if (!item.author) continue;
    const key = `${item.forge}:${item.author}`.toLowerCase();
    const have = byKey.get(key);
    if (!have)
      byKey.set(key, {
        value: key,
        text: item.author,
        group: grouped ? forgeLabelOf(item.forge) : undefined,
        imageUrl: item.authorAvatarUrl || undefined,
        imageKind: 'avatar',
        forge: item.forge,
      });
    else if (!have.imageUrl && item.authorAvatarUrl)
      have.imageUrl = item.authorAvatarUrl;
  }
  return [...byKey.values()].sort((a, b) => a.value.localeCompare(b.value));
}
