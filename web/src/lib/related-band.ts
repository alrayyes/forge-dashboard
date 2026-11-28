// The Related band at the top of the pull request and issue dialogs (#4220):
// which rows it has, how many items it counts and the words of its fold. What
// each pill says stays with closing-issues.ts, mentioned-issues.ts and
// linked-pull-requests.ts, and RelatedPills.svelte draws it; this module is
// what they share. It imports nothing from them, so each can import it.

import type { PillFold } from './ui/pill-model.js';

/** How many pills a row of the band shows before the rest wait behind a count. List rows keep their own, SHOWN_PILLS. */
export const DIALOG_SHOWN_PILLS = 6;

/** What a pull request does to an issue, or an issue to a pull request. */
export type RelatedRelation = 'closes' | 'refs' | 'mentions';

/**
 * Whose dialog the band sits in, or which of an issue's two directions a row
 * is: 'issue' is what refers to the issue, 'issue-outgoing' what the issue
 * itself refers to (#4272).
 */
export type RelatedSide = 'pull-request' | 'issue' | 'issue-outgoing';

const DOES: Record<RelatedRelation, string> = {
  closes: 'Closes',
  refs: 'Refs',
  mentions: 'Mentions',
};

const LABELS: Record<RelatedSide, Record<RelatedRelation, string>> = {
  'pull-request': DOES,
  'issue-outgoing': DOES,
  issue: {
    closes: 'Closed by',
    refs: 'Referenced by',
    mentions: 'Mentioned by',
  },
};

/** A row's label, which is also the relation an accessible name leads with. */
export const relationLabel = (side: RelatedSide, relation: RelatedRelation) =>
  LABELS[side][relation];

/** The pills a row shows, and the ones kept behind the count. */
export function foldSplit<T>(list: T[], limit: number = DIALOG_SHOWN_PILLS) {
  return { shown: list.slice(0, limit), rest: list.slice(limit) };
}

/** The toggle's visible text. */
export const foldToggleText = (rest: number, expanded: boolean) =>
  expanded ? 'Show fewer' : `+${rest} more`;

/**
 * The toggle's accessible name. It starts with the visible text (WCAG 2.5.3)
 * and then says what the button does to which pills.
 */
export function foldToggleName(rest: number, expanded: boolean, what: string) {
  const text = foldToggleText(rest, expanded);
  return expanded
    ? `${text}, hides ${rest} ${what}`
    : `${text}, ${rest} more ${what}`;
}

type Ref = { repo: string; number: number };

/** The distinct items across the rows, not the rows: one item in two rows counts once. */
export function relatedCount(lists: (readonly Ref[] | undefined)[]) {
  const seen = new Set<string>();
  for (const list of lists)
    for (const item of list ?? [])
      seen.add(`${item.repo.toLowerCase()}#${item.number}`);
  return seen.size;
}

export type RelatedRow = {
  /** Unique in a band: an issue has a refs row for each direction. */
  key: string;
  relation: RelatedRelation;
  label: string;
};

/** The rows the band has, in order. A row with no items is left out, and so is the band when none has. */
export function relatedRows(
  side: RelatedSide,
  lists: Partial<Record<RelatedRelation, readonly unknown[] | undefined>>,
): RelatedRow[] {
  const order: RelatedRelation[] = ['closes', 'refs', 'mentions'];
  return order
    .filter((relation) => (lists[relation]?.length ?? 0) > 0)
    .map((relation) => ({
      key: side === 'issue-outgoing' ? `outgoing-${relation}` : relation,
      relation,
      label: relationLabel(side, relation),
    }));
}

export type RelatedBandRow = RelatedRow & { fold: PillFold };

export type RelatedBandData = { count: number; rows: RelatedBandRow[] };

type BandLists = Partial<Record<RelatedRelation, readonly Ref[] | undefined>>;
type BandFolds = Partial<Record<RelatedRelation, PillFold | null>>;

const rowsWithPills = (side: RelatedSide, lists: BandLists, folds: BandFolds) =>
  relatedRows(side, lists).flatMap((row) => {
    const fold = folds[row.relation];
    return fold ? [{ ...row, fold }] : [];
  });

/**
 * The band for one dialog: the rows that have items and pills, the count of
 * distinct items, and undefined when there is nothing to show. An issue's
 * band takes what the issue itself refers to as `outgoing`, drawn after the
 * rows of what refers to it.
 */
export function relatedBandData(
  side: RelatedSide,
  lists: BandLists,
  folds: BandFolds,
  outgoing?: { lists: BandLists; folds: BandFolds },
): RelatedBandData | undefined {
  const rows = [
    ...rowsWithPills(side, lists, folds),
    ...(outgoing
      ? rowsWithPills('issue-outgoing', outgoing.lists, outgoing.folds)
      : []),
  ];
  if (rows.length === 0) return undefined;
  const all = [lists, outgoing?.lists ?? {}].flatMap((l) => [
    l.closes,
    l.refs,
    l.mentions,
  ]);
  return { count: relatedCount(all), rows };
}

/**
 * What a band pill says: a cross-repo number goes in two nodes, so the repo
 * alone is cut short with an ellipsis and the number stays whole.
 */
export const refContent = (
  item: Ref,
  bare: boolean,
  text: string,
): { text: string; repoRef?: { repo: string; number: string } } =>
  bare
    ? { text }
    : { text: '', repoRef: { repo: item.repo, number: `#${item.number}` } };
