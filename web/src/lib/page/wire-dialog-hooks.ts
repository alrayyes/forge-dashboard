// The details dialog's hooks into the board. The markup binds them before the
// board exists, so each starts inert and `connect` points it at what the page
// made once it has. Moved out of Dashboard.svelte (#6994).

import type { IssueDialogItem } from '#lib/data/wire.js';
import type { ItemReference } from '#lib/issue-references.js';

type ItemRef = { forge: string; repo: string; number: number };

type DialogHooks = {
  escapeDetails: () => boolean;
  detailsClosed: () => void;
  // Draws an issue dialog's header status once its details say whether the
  // forge has the issue closed.
  issueStateShown: (closed: boolean, reasons: boolean) => void;
  // The dialog opened as an issue found a pull request (#4188).
  pullRequestFound: () => void;
  // An issue's details listed what refers to it (#4271).
  issueReferencesRead: (
    references: ItemReference[],
    shippedIn?: IssueDialogItem['shippedIn'],
  ) => void;
  foundReferencesRead: (item: ItemRef, references: ItemReference[]) => void;
  // A reference in the dialog's text was clicked (#3744).
  referenceFollowed: (
    ref: ItemRef & { url: string; untracked?: boolean },
    triggerId: string,
  ) => boolean;
  referenceWarmed: (ref: ItemRef) => void;
  // Whether the dashboard tracks a repository.
  repoTracked: (forge: string, repo: string) => boolean;
};

export type DialogHooksSource = {
  following: {
    warm: DialogHooks['referenceWarmed'];
    stateShown: DialogHooks['issueStateShown'];
    referencesRead: DialogHooks['issueReferencesRead'];
    foundRead: DialogHooks['foundReferencesRead'];
    pullRequestFound: DialogHooks['pullRequestFound'];
    followReference: DialogHooks['referenceFollowed'];
    trackedRepo: DialogHooks['repoTracked'];
  };
  handlers: Pick<DialogHooks, 'escapeDetails' | 'detailsClosed'>;
};

export function createDialogHooks() {
  const hooks: DialogHooks = {
    escapeDetails: () => false,
    detailsClosed: () => {},
    issueStateShown: () => {},
    pullRequestFound: () => {},
    issueReferencesRead: () => {},
    foundReferencesRead: () => {},
    referenceFollowed: () => false,
    referenceWarmed: () => {},
    repoTracked: () => false,
  };
  const connect = ({ following, handlers }: DialogHooksSource) => {
    hooks.referenceWarmed = following.warm;
    hooks.issueStateShown = following.stateShown;
    hooks.issueReferencesRead = following.referencesRead;
    hooks.foundReferencesRead = following.foundRead;
    hooks.pullRequestFound = following.pullRequestFound;
    hooks.escapeDetails = handlers.escapeDetails;
    hooks.referenceFollowed = following.followReference;
    hooks.repoTracked = following.trackedRepo;
    hooks.detailsClosed = handlers.detailsClosed;
  };
  return { hooks, connect };
}
