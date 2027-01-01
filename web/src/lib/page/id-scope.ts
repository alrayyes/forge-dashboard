// The prefix that keeps a row's element ids apart from the same ids built
// inside the dialog, and the ids that depend on it. Moved out of the
// dashboard's script (#6994).

import { DIALOG_ID_SCOPE, domSafeId, prKey } from '../data/pull-key';

type Keyed = { forge: string; repo: string; number: number };

export type IdScopeDeps = {
  dialogOpen: () => boolean;
};

export function createIdScope({ dialogOpen }: IdScopeDeps) {
  let scope = '';

  // Runs a build with the dialog's prefix, so the ids it makes are the ones
  // the footer's buttons are described by (#4531).
  function scoped<T>(build: () => T): T {
    scope = DIALOG_ID_SCOPE;
    try {
      return build();
    } finally {
      scope = '';
    }
  }

  // The prefix to look a button up by when nothing is being built: the
  // dialog's while it is open (it is modal, so it is where the user is),
  // the row's otherwise.
  function active(): string {
    return dialogOpen() ? DIALOG_ID_SCOPE : '';
  }

  // The one place on a row that says what the pull request is waiting on or
  // blocked by (#1375). A locked Merge is described by it.
  function statusAreaId(item: Keyed): string {
    return `${scope}status-area-${domSafeId(prKey(item))}`;
  }

  function waitChipTipId(pr: Keyed): string {
    return `${scope}wait-chip-tip-${domSafeId(prKey(pr))}`;
  }

  return { current: () => scope, scoped, active, statusAreaId, waitChipTipId };
}
