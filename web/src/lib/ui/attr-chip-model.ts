import type { Retyped } from '../data/api.js';
import { labelChipStyle } from '../label-color';

// What AttrChip.svelte draws: an attribute chip on a row, or one of the chips
// in the details dialog's header. The facts are read once, as the caller
// draws, so what is on screen stays as drawn.

export type AttrIconName =
  | 'auto-merge'
  | 'draft'
  | 'bot'
  | 'behind'
  | 'auto-update'
  // An issue's due date.
  | 'calendar'
  // Someone else's issue or pull request.
  | 'person'
  // The Main branches page's "No pipeline" and release tag.
  | 'no-pipeline'
  | 'tag'
  // A git branch's name (#8252).
  | 'branch'
  // The same page's repository counts.
  | 'star'
  | 'fork'
  // The issue state menu's items (#8256).
  | 'check-circle'
  | 'not-planned'
  | 'comment'
  | 'reopen';

export type AttrChipModel = {
  /** The class after attr-chip, if any. */
  name?: string;
  label: string;
  /** A label chip's colours, as the row draws them. Absent is neutral. */
  style?: string;
  icon?: AttrIconName;
  /** The element's id, when something is described by the chip. */
  id?: string;
  /** Words after the label for a screen reader only. */
  more?: string;
  /** A second line of the chip: who holds a Forgejo auto-merge. */
  note?: string;
  /** The "earlier answer" words while the forge can't be asked, else empty. */
  earlier?: string;
  /** A row's marker for earlier data: whose, and the server's sentence. */
  stale?: { forge: string; message: string; id: string };
};

/** A chip for each of an item's labels. The server sends none as null. */
export function labelChips(
  labels:
    | readonly Retyped<'Label', { name: string; color?: string }>[]
    | null
    | undefined,
): AttrChipModel[] {
  return (labels ?? []).map(({ name, color }) => {
    const style = labelChipStyle(color);
    return style
      ? { name: 'label', label: name, style }
      : { name: 'label', label: name };
  });
}
