// What ItemPills.svelte draws: pills that open an item, a few of them at once
// and the rest behind a count. The words are the caller's; the component only
// puts them in place.

/** One pill, in the words and classes it shows. */
export type PillModel = {
  /** Stable across redraws, so a closed dialog finds the pill again. */
  id: string;
  className: string;
  /** The accessible name. */
  name: string;
  title: string;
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
  /** Built by the caller; the pill puts it after its text. */
  badge?: HTMLElement;
};

export type PillRow<T> = {
  items: T[];
  /** How many show before the rest wait behind a count. */
  limit: number;
  /** Rows with one key share whether the reader opened the rest. */
  expandKey: string;
  pill: (item: T) => PillModel;
  moreName: (count: number) => string;
};
