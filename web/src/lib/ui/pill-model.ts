// What ItemPill.svelte and ItemPills.svelte draw: a list row's pill, which
// opens an item, and the Related band's, which is a link. The words are the
// caller's; the components only put them in place.

import type { Range } from '../search-marks.js';
import type { CiPillDraw } from './ci-pill-model.js';

/** What a pill points at, which its icon shows. */
export type PillKind = 'issue' | 'pullRequest';

type PillContent = {
  /** Left out when nobody knows, and the pill then has no icon. */
  kind?: PillKind;
  className: string;
  /** The accessible name. */
  name: string;
  title?: string;
  /** Also say `title` in a tip shown on keyboard focus. */
  tipped: boolean;
  /** A first word in bold: the relation. */
  word?: string;
  /** What follows the word, up to a cross-repo reference. */
  text: string;
  /** What a search matched in `text`. */
  marks?: Range[];
  /** A number in another repository, whose name alone may be cut short. */
  repoRef?: { repo: string; number: string };
  /** What follows the reference. */
  tail?: string;
  /** A last word drawn in the Merged colour. */
  merged?: string;
  /** The word a closed issue's pill shows beside its struck-through text. */
  closed?: string;
  /** A pipeline's CI pill, drawn after the text. */
  badge?: CiPillDraw;
  /** A pipeline as a glyph in its colour, its state in hidden text: an issue
   * row's, where a linked pull request has no room for the pill. */
  glyph?: CiPillDraw;
};

/** A list row's pill: a button. */
export type PillModel = PillContent & {
  /** A bare number after its group's lead word: no native title, the tip
   * answers hover as well as focus. */
  ref?: boolean;
  /** Stable across redraws, so a closed dialog finds the pill again. */
  id: string;
  title: string;
};

/** The Related band's pill: a link. */
export type LinkPillModel = PillContent & {
  href: string;
  /** The forge's own page, opened in a new tab. */
  newTab: boolean;
  /** Adds the link's own listeners, once, when it is first drawn. */
  wire?: (link: HTMLAnchorElement) => void;
};

/** How many numbers a row shows across its groups; the rest wait behind "+N". */
export const SHOWN_REFS = 3;

export type PillRow<T> = {
  items: T[];
  /** Names the group, and keys it in a list of groups. */
  key: string;
  /** The relation, said once before the group's numbers ("Closes"). */
  lead: string;
  /** "strong" for a relation that changes the item ("Closes"), "muted" for
   * one that only points at it ("Refs"). */
  tone: 'strong' | 'muted';
  pill: (item: T) => PillModel;
  /** Whether a search matched this item, which then shows. */
  matches?: (item: T) => boolean;
};

/**
 * Each row's items that show: what a search matched, however many, and the
 * first others while there is room, all in their own order.
 */
export function shownPills<T>(rows: PillRow<T>[]): T[][] {
  const matched = rows.flatMap((row) =>
    row.items.filter((item) => row.matches?.(item)),
  );
  let spare = SHOWN_REFS - matched.length;
  return rows.map((row) =>
    row.items.filter((item) => row.matches?.(item) || spare-- > 0),
  );
}

/** The pills of one row of the Related band, and the words its fold needs. */
export type PillFold = {
  /** Folds with one key share whether the reader opened the rest. */
  key: string;
  /** What the pills are, for the toggle's accessible name. */
  what: string;
  pills: LinkPillModel[];
};
