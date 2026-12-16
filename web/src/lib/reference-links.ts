import { isPlainClick } from './plain-click.js';

// A `#12` or `owner/repo#12` in rendered Markdown for a repository the
// dashboard tracks is a real link to the dashboard's own address that also
// carries the repository and number (markdown.ts). This reads them back from
// a click so the dialog host can open that item where the reader is, and
// leaves a modified or middle click to the browser.

export type ClickedReference = {
  repo: string;
  number: number;
  /** The item's page on the forge, for a dialog that has nothing else to show. */
  url: string;
  /** The repository is not one the dashboard tracks: the forge may not show it. */
  untracked: boolean;
  anchor: unknown;
};

/** The reference a node sits in, if it is one the dashboard rendered. */
export function referenceAt(target: unknown): ClickedReference | null {
  const node = target as { closest?: (selector: string) => unknown } | null;
  const anchor = node?.closest?.('a[data-ref-number]') as {
    dataset: {
      refRepo?: string;
      refNumber?: string;
      refUrl?: string;
      refUntracked?: string;
    };
  } | null;
  const { refRepo, refNumber, refUrl } = anchor?.dataset ?? {};
  if (!anchor || !refRepo || !refNumber || !/^[0-9]+$/.test(refNumber))
    return null;
  return {
    repo: refRepo,
    number: Number(refNumber),
    url: refUrl ?? '',
    untracked: anchor.dataset.refUntracked !== undefined,
    anchor,
  };
}

export function referenceFromClick(
  event: Pick<
    MouseEvent,
    | 'defaultPrevented'
    | 'button'
    | 'metaKey'
    | 'ctrlKey'
    | 'shiftKey'
    | 'altKey'
  > & { target: unknown },
): ClickedReference | null {
  if (!isPlainClick(event)) return null;
  return referenceAt(event.target);
}

/**
 * The click glue every dialog host shares (#7541). A plain click on a
 * reference names its anchor if it has no id yet and `newId` is given, so focus can return to it,
 * hands the reference to `open` and keeps the browser from following the
 * link. `open` returning `false` means it did not take the click, so the
 * link is followed after all.
 */
export function onReferenceClick(
  event: Parameters<typeof referenceFromClick>[0] & {
    preventDefault: () => void;
  },
  open: (found: ClickedReference, from: string) => boolean,
  newId?: () => string,
): void {
  const found = referenceFromClick(event);
  if (!found) return;
  const anchor = found.anchor as { id: string };
  if (!anchor.id && newId) anchor.id = newId();
  if (open(found, anchor.id) !== false) event.preventDefault();
}
