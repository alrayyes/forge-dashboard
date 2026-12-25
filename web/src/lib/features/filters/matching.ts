// Which of a page's rows a set of filters lets through, which filters exclude
// one, and the pool each filter's own choices are built from (#5182).

import type { FilterableItem } from '../../data/filterable-item.js';
import {
  matchesAutoMerge,
  matchesBlocked,
  matchesFrom,
  matchesQuickFilter,
  matchesRefs,
} from '../../data/row-matching.js';
import { carriesAny, labelKey, parsePick } from '../../label-filter.js';
import { numberMarks, textMarks } from '../../search-marks.js';
import { carriesMilestone } from './milestone-pick.js';
import { effectiveForge } from './pill-groups.js';
import { titleRuleHides } from './title-rule.js';

export function minutesAgo(iso: string): number {
  return Math.max(
    0,
    Math.round((Date.now() - new Date(iso).getTime()) / 60000),
  );
}

// The title box also takes a ticket number: `1884` or `#1884` matches numbers
// that start with it. The # is optional and does not change what matches, so a
// year or a version in a title stays findable and a title that holds `#1884`
// as typed does too. Issues, pull requests and Bot PRs all match this way.
// A pull request also matches the number of an issue it closes or refs, the
// same way; one it only mentions does not count.
// An issue also matches the title of its milestone, so a release or a goal
// lists its issues; a row with no milestone matches on its own title only.
// What a row marks comes from the same two functions (#8468).
export function matchesTitleTerm(item: FilterableItem, term: string): boolean {
  if (!term) return true;
  const inText = (text: string) => textMarks(text, term).length > 0;
  if (inText(item.title) || (item.milestone && inText(item.milestone.title)))
    return true;
  if (item.number === undefined) return false;
  const linked = [...(item.closesIssues ?? []), ...(item.refsIssues ?? [])] as {
    number: number;
  }[];
  return [item.number, ...linked.map((issue) => issue.number)].some(
    (number) => numberMarks(number as number, term).length > 0,
  );
}

// shared carries the fields that apply to both pull requests and
// issues; extra carries whichever board-owned field applies to this
// item's own entity type (quick and autoMerge for a pull request,
// hideDependencyDashboard for an issue) — the caller passes only the
// one relevant to isPR.
export function matchesFilters(
  item: FilterableItem,
  isPR: boolean,
  shared: Record<string, string>,
  extra: Record<string, string> | undefined,
): boolean {
  return failingFilters(item, isPR, shared, extra).length === 0;
}

// Which active filters exclude an item, by the key each is stored under
// (shared.repo, pr.ci, ...). Empty when it matches. Show row
// (#723) uses it to say what hides a row and to clear exactly those.
export function failingFilters(
  item: FilterableItem,
  isPR: boolean,
  shared: Record<string, string>,
  extra: Record<string, string> | undefined,
): string[] {
  const failing = sharedFailures(item, shared);
  failing.push(
    ...(isPR
      ? pullRequestFailures(item, extra)
      : issueFailures(item, shared, extra)),
  );
  return failing;
}

function olderThan(iso: string, minutes: string | undefined): boolean {
  return !!minutes && minutesAgo(iso) > Number(minutes);
}

// The filters both pages have.
function sharedFailures(
  item: FilterableItem,
  shared: Record<string, string>,
): string[] {
  const repoKey = `${item.forge}:${item.repo}`.toLowerCase();
  const failing: string[] = [];
  const forge = effectiveForge(shared.forge);
  if (forge && item.forge !== forge) failing.push('forge');
  if (!pickedHas(shared.repo, repoKey)) failing.push('repo');
  if (shared.title && !matchesTitleTerm(item, shared.title))
    failing.push('title');
  if (!pickedHas(shared.author, `${item.forge}:${item.author || ''}`))
    failing.push('author');
  if (olderThan(item.createdAt, shared.created)) failing.push('created');
  if (olderThan(item.updatedAt, shared.updated)) failing.push('updated');
  // Any of the picked labels (shared.label holds one or several).
  if (!carriesAny(item.labels, shared.label)) failing.push('label');
  // Outside contributors only (#8048); both pages have it.
  if (!matchesFrom(item, shared.from)) failing.push('from');
  return failing;
}

function pullRequestFailures(
  item: FilterableItem,
  extra: Record<string, string> | undefined,
): string[] {
  const failing: string[] = ['ci', 'merge', 'review'].filter(
    (group) => !matchesQuickFilter(item, extra?.[group]),
  );
  if (!matchesAutoMerge(item, extra?.autoMerge)) failing.push('autoMerge');
  if (!matchesRefs(item, true, extra?.refs)) failing.push('refs');
  return failing;
}

function issueFailures(
  item: FilterableItem,
  shared: Record<string, string>,
  extra: Record<string, string> | undefined,
): string[] {
  const failing: string[] = [];
  // Only issues are in a milestone here; a pull request is never held back by it.
  if (!carriesMilestone(item.milestone, shared.milestone))
    failing.push('milestone');
  if (!matchesRefs(item, false, extra?.refBy)) failing.push('refBy');
  if (!matchesBlocked(item, extra?.blocked)) failing.push('blocked');
  // A bot's housekeeping issue (Renovate's Dependency Dashboard): the
  // server says which ones those are (#980), so this only reads the flag.
  if (extra?.hideDependencyDashboard && item.housekeeping)
    failing.push('hideDependencyDashboard');
  // The user's own hide rule on the Issues page (#1593).
  if (titleRuleHides(extra?.hideTitleRegex, item.title))
    failing.push('hideTitleRegex');
  return failing;
}

// The items a filter's own choices are built from (#1427): what the page can
// show, so a choice never leads to an empty list. That is the page's items
// that every shared filter except excludeKey lets through (leaving the
// filter's own selection out, or a picked value would hide its siblings), and
// that the page's own default hiding lets through too. extra is that
// hiding: hideDependencyDashboard on the Issues page, so a repo whose only
// issue is Renovate's Dependency Dashboard isn't offered while it's hidden.
export type PoolKey =
  | ''
  | 'title'
  | 'repo'
  | 'author'
  | 'label'
  | 'milestone'
  | 'forge'
  | 'from'
  | 'created'
  | 'updated';

export function optionPool(
  items: FilterableItem[],
  isPR: boolean,
  shared: Record<string, string>,
  excludeKey: PoolKey,
  extra?: Record<string, string>,
): FilterableItem[] {
  const scoped = { ...shared };
  if (excludeKey) scoped[excludeKey] = '';
  return items.filter((item) => matchesFilters(item, isPR, scoped, extra));
}

// Does the item's value (a repo key, an author) match any of the picked ones?
// Nothing picked lets it through.
function pickedHas(saved: string | undefined, value: string): boolean {
  const picked = parsePick(saved);
  return picked.length === 0 || picked.includes(labelKey(value));
}
