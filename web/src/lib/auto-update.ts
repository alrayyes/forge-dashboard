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
};

// The switch's state, or null where the server sent none (an older server).
export function autoUpdateControl(
  state: AutoUpdate | undefined,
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
  const own = state.source === 'pullRequest';
  return {
    checked: state.enabled,
    disabled: false,
    note: noteOf(state),
    canReset: own,
  };
}

const HERE = 'Changing it here applies to this pull request only.';

// Why the switch stands where it does, or what stopped the last update.
function noteOf(state: AutoUpdate): string {
  // A switch just turned off keeps the last failure until the next snapshot.
  if (state.failure && state.enabled)
    return `The last update failed: ${state.failure.reason}`;
  if (state.source === 'pullRequest')
    return `Set for this pull request. ${HERE}`;
  if (state.source === 'autoMerge')
    return `On because auto-merge is set. ${HERE}`;
  return `Follows the repo's setting. ${HERE}`;
}

// The row's marker, only where the pull request's value is its own choice.
export function autoUpdateBadge(state: AutoUpdate | undefined): string | null {
  if (!state || state.unavailable || state.source !== 'pullRequest')
    return null;
  return state.enabled ? 'Auto-update on' : 'Auto-update off';
}
