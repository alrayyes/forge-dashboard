// What the page says about a pull request's automatic branch update. The server
// works out the state (components.schemas.AutoUpdate); nothing here decides it.

import type { Retyped, Schema } from './data/api.js';

// Any code is taken: the page only shows the reason.
export type AutoUpdate = Omit<Schema<'AutoUpdate'>, 'unavailable'> &
  Retyped<
    'AutoUpdate',
    {
      unavailable: Retyped<
        'AutoUpdateUnavailable',
        { code: string; reason: string }
      > | null;
    }
  >;

export type AutoUpdateControl = {
  checked: boolean;
  // The switch is drawn aria-disabled, still focusable, with the reason as
  // its visible note.
  disabled: boolean;
  note: string;
  // Show "Use the repo's setting": the pull request has a choice of its own.
  canReset: boolean;
  // Printed on the row, under the switches: why it is on where nobody here
  // switched it on (#9152).
  rowReason?: string;
  // The page-wide switch that locks this one, by its label, where one does.
  keptBy?: PageSwitchLabel;
};

export type PageSwitchLabel = 'Auto-update all' | 'Auto-rebase all';

// The line above the rows that describes every switch a page-wide one locks.
export const PAGE_LINE_ID = 'page-auto-update-line';

// The Bots page rebases, so its page-wide switch says so.
export const pageSwitchLabel = (bots: boolean): PageSwitchLabel =>
  bots ? 'Auto-rebase all' : 'Auto-update all';

// The switch's state, or null where the server sent none (an older server).
// `kind` is the pull request's, which says which page's switch can lock it.
export function autoUpdateControl(
  state: AutoUpdate | undefined,
  kind?: string,
): AutoUpdateControl | null {
  if (!state) return null;
  if (state.unavailable) {
    return {
      checked: false,
      disabled: true,
      note: state.unavailable.reason,
      canReset: false,
    };
  }
  if (state.source === 'page') return keptControl(state, kind);
  const own = state.source === 'pullRequest';
  return {
    checked: state.enabled,
    disabled: false,
    note: noteOf(state),
    canReset: own,
    ...(state.source === 'autoMerge' && state.enabled
      ? { rowReason: BY_AUTO_MERGE }
      : {}),
  };
}

// The page keeps every pull request up to date, so this one can't be changed on
// its own until that is turned off.
function keptControl(state: AutoUpdate, kind?: string): AutoUpdateControl {
  const keptBy = pageSwitchLabel(kind === 'dependency');
  const set = `${keptBy} set it. Turn that off to change this.`;
  return {
    checked: true,
    disabled: true,
    note: state.failure ? `${set} ${failed(state.failure.reason)}` : set,
    canReset: false,
    keptBy,
  };
}

const failed = (reason: string) => `The last update failed: ${reason}`;

const BY_AUTO_MERGE = 'On because auto-merge is set';
const HERE = 'Changing it here applies to this pull request only.';

// Why the switch stands where it does, or what stopped the last update.
function noteOf(state: AutoUpdate): string {
  // A switch just turned off keeps the last failure until the next snapshot.
  if (state.failure && state.enabled) return failed(state.failure.reason);
  if (state.source === 'pullRequest')
    return `Set for this pull request. ${HERE}`;
  if (state.source === 'autoMerge') return `${BY_AUTO_MERGE}. ${HERE}`;
  return `Follows the repo's setting. ${HERE}`;
}

// The row's marker, only where the pull request's value is its own choice.
export function autoUpdateBadge(state: AutoUpdate | undefined): string | null {
  if (!state || state.unavailable || state.source !== 'pullRequest')
    return null;
  return state.enabled ? 'Auto-update on' : 'Auto-update off';
}
