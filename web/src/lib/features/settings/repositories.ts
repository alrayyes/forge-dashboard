// What the Settings Repositories section works out from the repos the
// dashboard read carries: which rows a filter keeps, what an icon button is
// called, which repos follow a default and which have their own setting. No DOM
// here, so the section stays the one place that touches elements.

import {
  type ChoiceGroup,
  choiceGroup,
  forgeChoice,
} from '#lib/data/shared-choice.js';
import type { Retyped } from '../../data/api.js';
import { forgeIds } from '../../data/forges';
import { filterBarOffered, offerForges, searchOffered } from '../../filters';
import { textMarks } from '../../ui/search-marks.js';

export type RepoRow = Retyped<
  'RepoStatus',
  {
    forge: string;
    fullName: string;
    ignored: boolean;
    ignoredPRs?: boolean;
    ignoredIssues?: boolean;
    autoUpdateBranch: boolean;
    rebaseBots: boolean;
    // A choice stored for this repo, whether or not it matches the default.
    autoUpdateBranchOwn?: boolean;
    rebaseBotsOwn?: boolean;
    // Set by the dashboard read; the polling-only filter reads it (#4028).
    hasWebhook?: boolean;
  }
>;

export type RepositoriesFilter = {
  // '' is every forge.
  forge: string;
  search: string;
  // Only repos with no confirmed webhook (#4028).
  pollingOnly?: boolean;
  // Which ignore state the list shows; unset is 'active', today's view (#4854).
  ignored?: IgnoredView;
  // Repos that follow the defaults, or have their own setting; unset is 'all'.
  setting?: SettingView;
};

export type SettingView = 'all' | 'default' | 'own';

export type IgnoredView = 'active' | 'all' | 'only';
export type IgnoreScope = '' | 'prs' | 'issues' | 'both';

export type RepoSortKey = 'forge' | 'fullName';

export const NO_FILTER: RepositoriesFilter = { forge: '', search: '' };

export function filtersAreClear(filter: RepositoriesFilter): boolean {
  return (
    filter.forge === '' &&
    filter.search === '' &&
    !filter.pollingOnly &&
    (filter.ignored ?? 'active') === 'active' &&
    (filter.setting ?? 'all') === 'all'
  );
}

function matchesForge(r: RepoRow, filter: RepositoriesFilter): boolean {
  return !filter.forge || r.forge === filter.forge;
}

function matchesSearch(r: RepoRow, filter: RepositoriesFilter): boolean {
  return !filter.search || textMarks(r.fullName, filter.search).length > 0;
}

export const repoKey = (r: Pick<RepoRow, 'forge' | 'fullName'>) =>
  `${r.forge}:${r.fullName}`;

function matchesIgnored(r: RepoRow, filter: RepositoriesFilter): boolean {
  const view = filter.ignored ?? 'active';
  return view === 'all' || (view === 'only') === !!r.ignored;
}

const hasOwnSetting = (r: RepoRow) =>
  !!(r.autoUpdateBranchOwn || r.rebaseBotsOwn);

// Both go by what is stored, not by the value. Own leaves out ignored repos.
function matchesSetting(r: RepoRow, filter: RepositoriesFilter): boolean {
  const view = filter.setting ?? 'all';
  if (view === 'all') return true;
  return view === 'own' ? hasOwnSetting(r) && !r.ignored : !hasOwnSetting(r);
}

// How many repos the count is out of: those the Ignored view covers, plus any
// kept row, so "shown" never exceeds it and the default view doesn't count
// repos it hides.
export function repoScope(
  repos: RepoRow[],
  filter: RepositoriesFilter,
  keep: ReadonlySet<string> = new Set(),
): number {
  return repos.filter((r) => keep.has(repoKey(r)) || matchesIgnored(r, filter))
    .length;
}

// "Showing 12 of 78 repos", or "Showing all 78 repos" when nothing is cut.
export function repoCountText(shown: number, total: number): string {
  const noun = total === 1 ? 'repo' : 'repos';
  return shown === total
    ? `Showing all ${total} ${noun}`
    : `Showing ${shown} of ${total} ${noun}`;
}

// The repos the table shows. A repo whose key is in `keep` was just toggled,
// so it stays where it is, whatever the ignored view and the Setting filter
// say, until the filter changes.
export function filterRepos<T extends RepoRow>(
  repos: T[],
  filter: RepositoriesFilter,
  keep: ReadonlySet<string> = new Set(),
): T[] {
  return repos.filter(
    (r) =>
      (keep.has(repoKey(r)) ||
        (matchesIgnored(r, filter) && matchesSetting(r, filter))) &&
      matchesForge(r, filter) &&
      matchesSearch(r, filter) &&
      (!filter.pollingOnly || r.hasWebhook === false),
  );
}

// The Forge pills, by the other pages' rule: the forges of the repos every
// other filter leaves, plus the picked one so it can be cleared. Empty when
// the group is not drawn: no results, or only one forge tracked at all.
export function forgeChoices(
  repos: RepoRow[],
  filter: RepositoriesFilter,
): string[] {
  const present = new Set(
    filterRepos(repos, { ...filter, forge: '' }).map((r) => r.forge),
  );
  const tracked = new Set(repos.map((r) => r.forge));
  const { hidden, forges } = offerForges(present, filter.forge, tracked);
  if (hidden) return [];
  // Registry order, then any forge the registry doesn't know.
  const known = forgeIds().filter((f) => forges.has(f));
  return [...known, ...[...forges].filter((f) => !known.includes(f))];
}

// The Ignored group's choices in the order they are drawn: All first, as in
// every group. Unset is 'active', which is not the first.
const IGNORED_CHOICES: IgnoredView[] = ['all', 'active', 'only'];

// The choices the group draws: one only when picking it would give a different,
// non-empty list, or it is the active one. The default comes with them, so a
// pick can be undone. Empty when the group is not drawn. Rows kept after a
// toggle are left out: a pick lets go of them.
export function ignoredChoices(
  repos: RepoRow[],
  filter: RepositoriesFilter,
): IgnoredView[] {
  const picked = filter.ignored ?? 'active';
  const list = (ignored: IgnoredView) =>
    filterRepos(repos, { ...filter, ignored });
  const shown = new Set(list(picked));
  const offered = IGNORED_CHOICES.filter((view) => {
    if (view === 'active') return false;
    if (view === picked) return true;
    const next = list(view);
    return (
      next.length > 0 &&
      (next.length !== shown.size || !next.every((r) => shown.has(r)))
    );
  });
  if (offered.length === 0) return [];
  return IGNORED_CHOICES.filter(
    (view) => view === 'active' || offered.includes(view),
  );
}

// The Setting group has something to tell apart only once a repo has its own
// setting. A picked choice keeps it, so it can be undone.
export function settingOffered(
  repos: RepoRow[],
  filter: RepositoriesFilter,
): boolean {
  return (
    (filter.setting ?? 'all') !== 'all' ||
    repos.some((r) => hasOwnSetting(r) && !r.ignored)
  );
}

// How many repos the list would hold with `over` picked in place of what its
// group has: the number on a pill, and none dims it (#7363, #8673). Rows kept
// after a toggle are left out, since a pick lets go of them.
export function repoPickCount(
  repos: RepoRow[],
  filter: RepositoriesFilter,
  over: Partial<RepositoriesFilter>,
): number {
  return filterRepos(repos, { ...filter, ...over }).length;
}

// What Forge and Setting draw as pressed. Ignored starts on Active, not All,
// so it has nothing to stand in for.
export function repoChoiceGroups(
  repos: RepoRow[],
  filter: RepositoriesFilter,
): { forge: ChoiceGroup<string>; setting: ChoiceGroup<SettingView> } {
  const count = (over: Partial<RepositoriesFilter>) =>
    repoPickCount(repos, filter, over);
  return {
    forge: forgeChoice(filter.forge, filterRepos(repos, filter)),
    setting: choiceGroup<SettingView>(filter.setting ?? 'all', 'all', {
      all: count({ setting: 'all' }),
      default: count({ setting: 'default' }),
      own: count({ setting: 'own' }),
    }),
  };
}

// A row kept after a toggle is still on screen, so it counts too.
export function searchShown(
  repos: RepoRow[],
  filter: RepositoriesFilter,
  keep: ReadonlySet<string> = new Set(),
): boolean {
  const rows = filterRepos(repos, { ...filter, search: '' }, keep).length;
  return searchOffered(rows, filter.search);
}

// One repo has nothing to filter, unless a filter is set, or the repo is
// ignored and the Ignored group is the way to see it.
export function barShown(
  repos: RepoRow[],
  filter: RepositoriesFilter,
): boolean {
  return filterBarOffered(
    repos.length,
    filtersAreClear(filter) && !repos.some((r) => r.ignored),
  );
}

export function sortRepos<T extends RepoRow>(
  repos: T[],
  key: RepoSortKey,
  dir: 'asc' | 'desc',
): T[] {
  const sign = dir === 'desc' ? -1 : 1;
  return repos.slice().sort((a, b) => {
    const first = a[key].localeCompare(b[key]);
    if (first !== 0) return first * sign;
    return a.fullName.localeCompare(b.fullName) * sign;
  });
}

// The fixed accessible names of the icon buttons. The state is aria-pressed,
// never a word in the name.
export const autoUpdateName = (fullName: string) =>
  `Auto-update on ${fullName}`;
export const rebaseBotsName = (fullName: string) =>
  `Rebase bots on ${fullName}`;
export const ignoreName = (fullName: string) => `Ignore ${fullName}`;

// A control's tooltip: what it does, its state, and what a press does. The
// accessible name stays fixed; this is the sighted hover and focus text.
export const toggleTip = (label: string, on: boolean) =>
  `${label}: ${on ? 'on. Press to turn off' : 'off. Press to turn on'}`;
export const lockedTip = (label: string) =>
  `${label}: off, locked. The reason is below`;
const SCOPE_NOUN: Record<Exclude<IgnoreScope, ''>, string> = {
  prs: 'pull requests',
  issues: 'issues',
  both: 'pull requests and issues',
};

export function ignoreScopeOf(
  r: Pick<RepoRow, 'ignored' | 'ignoredPRs' | 'ignoredIssues'>,
): IgnoreScope {
  if (!r.ignored) return '';
  if (r.ignoredPRs && r.ignoredIssues) return 'both';
  return r.ignoredIssues ? 'issues' : 'prs';
}

// The row's own words for what is ignored, so the state is never colour alone.
export const ignoreScopeWords = (scope: IgnoreScope) =>
  scope ? `Ignored: ${SCOPE_NOUN[scope]}` : '';

export const ignoreTip = (scope: IgnoreScope) =>
  scope
    ? `Ignore: ${SCOPE_NOUN[scope]}. Choose another scope, or turn it off`
    : 'Ignore: off. Choose what to ignore';

// The two settings with a default, by the server's names for them.
export type Automation = 'autoUpdateBranch' | 'rebaseBots';
export type Automations = Record<Automation, boolean>;

export const ownFlag = {
  autoUpdateBranch: 'autoUpdateBranchOwn',
  rebaseBots: 'rebaseBotsOwn',
} as const satisfies Record<Automation, keyof RepoRow>;

const WORDS: Record<Automation, string> = {
  autoUpdateBranch: 'auto-update',
  rebaseBots: 'rebase bots',
};

export const automationWords = (control: Automation) => WORDS[control];

// What holds a repo off whatever the default says: its pull requests are
// ignored, or its forge can't run rebase bots. Ignoring only the issues
// doesn't.
const heldOff = (r: RepoRow, control: Automation, locked: boolean) =>
  !!r.ignoredPRs || (locked && control === 'rebaseBots');

// The value of a repo with no choice of its own.
export function followedValue(
  r: RepoRow,
  control: Automation,
  byDefault: boolean,
  locked: boolean,
): boolean {
  return byDefault && !heldOff(r, control, locked);
}

// Whether the server stores a choice for a repo set to `value` on its row. It
// drops one that matches the default, unless that is an "on" something holds
// off.
export function keepsOwnChoice(
  r: RepoRow,
  control: Automation,
  value: boolean,
  byDefault: boolean,
  locked: boolean,
): boolean {
  return value !== byDefault || (value && heldOff(r, control, locked));
}

// The stored choices "Use the default" can clear: setting the row to the
// default drops a choice, but not where the server keeps it.
export function clearableSettings(
  r: RepoRow,
  defaults: Automations,
  locked: boolean,
): Automation[] {
  return (['autoUpdateBranch', 'rebaseBots'] as const).filter(
    (control) =>
      r[ownFlag[control]] &&
      !keepsOwnChoice(r, control, defaults[control], defaults[control], locked),
  );
}

export const ownSettingText = (r: RepoRow, controls: Automation[]) =>
  `Own setting: ${controls
    .map((c) => `${WORDS[c]} ${r[c] ? 'on' : 'off'}`)
    .join(', ')}`;

// How many repos a change to a default reaches, whatever the filters show.
export function defaultFollowers<T extends RepoRow>(
  repos: T[],
  control: Automation,
  lockOf: (repo: T) => string | null,
): number {
  return repos.filter(
    (r) => !r[ownFlag[control]] && !heldOff(r, control, lockOf(r) !== null),
  ).length;
}

export function defaultConfirmText(
  control: Automation,
  enabled: boolean,
  count: number,
): string {
  const who = count === 1 ? 'repo that follows' : 'repos that follow';
  return `Turn ${WORDS[control]} ${enabled ? 'on' : 'off'} for the ${count} ${who} the default?`;
}
