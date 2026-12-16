// What ItemPill.svelte and ItemPills.svelte draw: a list row's pill, which
// opens an item, and the Related band's, which is a link. The words are the
// caller's; the components only put them in place.

import type { CiPillDraw } from './ci-pill-model.js';

type PillContent = {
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

export type PillRow<T> = {
  items: T[];
  /** How many show before the rest wait behind a count. */
  limit: number;
  /** Rows with one key share whether the reader opened the rest. */
  expandKey: string;
  /** The relation said once before the pills ("Fixed by"), when they carry
   * the number alone. */
  lead?: string;
  pill: (item: T) => PillModel;
  moreName: (count: number) => string;
};

/** The pills of one row of the Related band, and the words its fold needs. */
export type PillFold = {
  /** Folds with one key share whether the reader opened the rest. */
  key: string;
  /** What the pills are, for the toggle's accessible name. */
  what: string;
  pills: LinkPillModel[];
};
