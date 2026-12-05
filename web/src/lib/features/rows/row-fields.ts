// Which fields a row draws. A field the filters have made the same on every
// row says nothing, so it is left off (#5857). Each decision counts values: it
// never names a forge, a repository or a person. A hidden value stays
// available in the filter that picked it.

import { parsePick } from '../../label-filter.js';

export interface RowFields {
  forge: boolean;
  repo: boolean;
  author: boolean;
}

/** The forge pill, while the rows drawn come from more than one forge. */
export function showForgePill(rows: readonly { forge: string }[]): boolean {
  return new Set(rows.map((row) => row.forge)).size > 1;
}

/** The repo name, unless the repo filter picks exactly one repo. */
export function showRepo(repoPick: string | undefined): boolean {
  return parsePick(repoPick).length !== 1;
}

/** The author, unless the author filter picks exactly one author. */
export function showAuthor(authorPick: string | undefined): boolean {
  return parsePick(authorPick).length !== 1;
}

export function rowFields(
  rows: readonly { forge: string }[],
  picks: { repo?: string; author?: string },
): RowFields {
  return {
    forge: showForgePill(rows),
    repo: showRepo(picks.repo),
    author: showAuthor(picks.author),
  };
}

/** Before any row is drawn: every field shows, as it always did. */
export const ALL_FIELDS: RowFields = { forge: true, repo: true, author: true };
