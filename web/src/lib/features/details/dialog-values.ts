import { DIALOG_ID_SCOPE, domSafeId, prKey } from '#lib/data/pull-key.js';
import type { IssueDialogItem, PullRequestItem } from '#lib/data/wire.js';
import type { OutgoingRows } from '#lib/issue-references.js';

export const CLOSED_STATUS = 'Closed. Reopen it if that was a mistake.';

// The Auto-merge row of the Automation card for a pull request closed in the
// dialog (#7281): off, and the reason.
export const CLOSED_AUTO_MERGE = {
  reason: 'This pull request is closed.',
  words: 'Off: this pull request is closed.',
};

export function reopenButtonId(key: string): string {
  return `${DIALOG_ID_SCOPE}reopen-${domSafeId(key)}`;
}

// The pull request a read-only dialog shows (the Issues page's, a draft or
// a hidden one, a number that turned out to be one), and the updatedAt the
// snapshot had for it at its last read: undefined while it isn't listed,
// null after a read that failed.
export type ReadOnlyPull = {
  forge: string;
  repo: string;
  number: number;
  seenUpdatedAt: string | null | undefined;
};

export const noOutgoing = (): OutgoingRows => ({
  closes: [],
  refs: [],
  mentions: [],
});

// A snapshot that no longer lists the open dialog's issue (it was
// closed), lists it again (reopened), or lists it changed has the dialog
// read the forge again, quietly, so its status and thread follow.
export function attributesSignature(
  item: IssueDialogItem,
  outgoing: OutgoingRows,
): string {
  return JSON.stringify([
    outgoing,
    item.labels,
    item.milestone ?? null,
    item.linkedPullRequests,
    item.referencedByPullRequests,
    item.mentionedByPullRequests,
    item.shippedIn ?? [],
  ]);
}

// The label chips are drawn again only when the labels changed: a change
// to a linked pull request leaves them as they are (#4328).
export function labelsOf(item: IssueDialogItem): string {
  return JSON.stringify(item.labels ?? []);
}

// No row was clicked, so focus goes back to the pull request's own title,
// or to the title filter box when the filters hide that row.
export function addressFocus(item: PullRequestItem) {
  return `details-trigger-${domSafeId(prKey(item))}`;
}

// Dropped from the address once it is answered, so a reload does not
// open it again. An answer that failed keeps it, and a reload tries again.
// `pr` unless told otherwise; the Issues page names `issue`.
export const dropFromAddress = (param = 'pr') => {
  const here = new URL(window.location.href);
  here.searchParams.delete(param);
  history.replaceState(
    history.state,
    '',
    here.pathname + here.search + here.hash,
  );
};
