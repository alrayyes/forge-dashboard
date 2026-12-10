// Which fields a row draws. A field the filters have made the same on every
// row says nothing, so it is left off (#5857). Each decision counts values: it
// never names a forge, a repository or a person. A hidden value stays
// available in the filter that picked it.

import { parsePick } from '../../label-filter.js';

type GroupBy = '' | 'repo' | 'forge' | 'milestone';

export interface RowFields {
  forge: boolean;
  repo: boolean;
  author: boolean;
  milestone: boolean;
}

/** The forge pill, while the rows drawn come from more than one forge. */
export function showForgePill(rows: readonly { forge: string }[]): boolean {
  return new Set(rows.map((row) => row.forge)).size > 1;
}

/**
 * The repo name, unless the repo filter picks exactly one repo or the list is
 * grouped by repo, where the heading above the rows already states it.
 */
export function showRepo(
  repoPick: string | undefined,
  groupBy: GroupBy = '',
): boolean {
  return groupBy !== 'repo' && parsePick(repoPick).length !== 1;
}

/** The author, unless the author filter picks exactly one author. */
export function showAuthor(authorPick: string | undefined): boolean {
  return parsePick(authorPick).length !== 1;
}

/** The milestone chip, unless the list is grouped by milestone: the heading says it. */
export function showMilestone(groupBy: GroupBy = ''): boolean {
  return groupBy !== 'milestone';
}

export function rowFields(
  rows: readonly { forge: string }[],
  picks: { repo?: string; author?: string },
  groupBy: GroupBy = '',
  page = '',
): RowFields {
  return {
    // The Bots page always names the forge: its pull requests are often all on
    // one while others are connected (#6285).
    forge: page === 'bots' || showForgePill(rows),
    repo: showRepo(picks.repo, groupBy),
    author: showAuthor(picks.author),
    milestone: showMilestone(groupBy),
  };
}

/** Before any row is drawn: every field shows, as it always did. */
export const ALL_FIELDS: RowFields = {
  forge: true,
  repo: true,
  author: true,
  milestone: true,
};
