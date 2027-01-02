// Which of a page's rows a set of filters lets through, which filters exclude
// one, and the pool each filter's own choices are built from (#5182).

import { effectiveForge } from '#lib/data/pill-groups.js';
import { titleRuleHides } from '#lib/data/title-rule.js';
import type { FilterRow } from '../../data/filterable-item.js';
import type { Instant } from '../../data/instant.js';
import {
  matchesAutoMerge,
  matchesBlocked,
  matchesFrom,
  matchesQuickFilter,
  matchesRefs,
} from '../../data/row-matching.js';
import { carriesAny, labelKey, parsePick } from '../../label-filter.js';
import { hasText, numberTerm } from '../../ui/search-marks.js';
import { carriesMilestone } from './milestone-pick.js';
import { matchesNeeds } from './needs.js';

export function minutesAgo(at: Instant): number {
  return Math.max(0, Math.round((Date.now() - new Date(at).getTime()) / 60000));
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
export function matchesTitleTerm(item: FilterRow, term: string): boolean {
  if (!term) return true;
  const inText = (text: string) => hasText(text, term);
  if (inText(item.title) || (item.milestone && inText(item.milestone.title)))
    return true;
  const digits = numberTerm(term);
  if (!digits || item.number === undefined) return false;
  const linked = [...(item.closesIssues ?? []), ...(item.refsIssues ?? [])] as {
    number: number;
  }[];
  return [item.number, ...linked.map((issue) => issue.number)].some((number) =>
    String(number).startsWith(digits),
  );
}

// shared carries the fields that apply to both pull requests and
// issues; extra carries whichever board-owned field applies to this
// item's own entity type (quick and autoMerge for a pull request,
// hideDependencyDashboard for an issue) — the caller passes only the
// one relevant to isPR.
export function matchesFilters(
  item: FilterRow,
  isPR: boolean,
  shared: Record<string, string>,
  extra: Record<string, string> | undefined,
): boolean {
  // Stops at the first filter that excludes it: every letter typed into the
  // title box asks this of every row (#8710).
  return !!failures(item, isPR, shared, extra).next().done;
}

// Which active filters exclude an item, by the key each is stored under
// (shared.repo, pr.ci, ...). Empty when it matches. Show row
// (#723) uses it to say what hides a row and to clear exactly those.
export function failingFilters(
  item: FilterRow,
  isPR: boolean,
  shared: Record<string, string>,
  extra: Record<string, string> | undefined,
): string[] {
  return [...failures(item, isPR, shared, extra)];
}

function* failures(
  item: FilterRow,
  isPR: boolean,
  shared: Record<string, string>,
  extra: Record<string, string> | undefined,
): Generator<string, void> {
  yield* sharedFailures(item, shared);
  if (isPR) yield* pullRequestFailures(item, extra);
  else yield* issueFailures(item, shared, extra);
}

function olderThan(at: Instant, minutes: string | undefined): boolean {
  return !!minutes && minutesAgo(at) > Number(minutes);
}

// The filters both pages have.
function* sharedFailures(
  item: FilterRow,
  shared: Record<string, string>,
): Generator<string, void> {
  const forge = effectiveForge(shared.forge);
  if (forge && item.forge !== forge) yield 'forge';
  if (
    shared.repo &&
    !pickedHas(shared.repo, `${item.forge}:${item.repo}`.toLowerCase())
  )
    yield 'repo';
  if (shared.title && !matchesTitleTerm(item, shared.title)) yield 'title';
  if (
    shared.author &&
    !pickedHas(shared.author, `${item.forge}:${item.author || ''}`)
  )
    yield 'author';
  if (olderThan(item.createdAt, shared.created)) yield 'created';
  if (olderThan(item.updatedAt, shared.updated)) yield 'updated';
  // Any of the picked labels (shared.label holds one or several).
  if (!carriesAny(item.labels, shared.label)) yield 'label';
  // Outside contributors only (#8048); both pages have it.
  if (!matchesFrom(item, shared.from)) yield 'from';
  if (!matchesNeeds(item, shared.needs)) yield 'needs';
}

function* pullRequestFailures(
  item: FilterRow,
  extra: Record<string, string> | undefined,
): Generator<string, void> {
  for (const group of ['ci', 'merge', 'review'])
    if (!matchesQuickFilter(item, extra?.[group])) yield group;
  if (!matchesAutoMerge(item, extra?.autoMerge)) yield 'autoMerge';
  if (!matchesRefs(item, true, extra?.refs)) yield 'refs';
}

function* issueFailures(
  item: FilterRow,
  shared: Record<string, string>,
  extra: Record<string, string> | undefined,
): Generator<string, void> {
  // Only issues are in a milestone here; a pull request is never held back by it.
  if (!carriesMilestone(item.milestone, shared.milestone)) yield 'milestone';
  if (!matchesRefs(item, false, extra?.refBy)) yield 'refBy';
  if (!matchesBlocked(item, extra?.blocked)) yield 'blocked';
  // A bot's housekeeping issue (Renovate's Dependency Dashboard): the
  // server says which ones those are (#980), so this only reads the flag.
  if (extra?.hideDependencyDashboard && item.housekeeping)
    yield 'hideDependencyDashboard';
  // The user's own hide rule on the Issues page (#1593).
  if (titleRuleHides(extra?.hideTitleRegex, item.title)) yield 'hideTitleRegex';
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
  | 'needs'
  | 'created'
  | 'updated';

export function optionPool<T extends FilterRow>(
  items: T[],
  isPR: boolean,
  shared: Record<string, string>,
  excludeKey: PoolKey,
  extra?: Record<string, string>,
): T[] {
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
