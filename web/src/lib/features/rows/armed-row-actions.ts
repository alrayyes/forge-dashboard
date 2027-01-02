// The buttons beside an armed row's Auto-merge switch that cure a
// branch behind its base: Update branch (#6370), or a bot's own rebase
// (#6380). A bot's is outlined; Update branch is drawn like any row action
// (#6481). Pure: the board hands in how to build each offer.

import {
  type ActionName,
  type AllowedAction,
  findAction,
} from '#lib/data/allowed-actions.js';

type Armed = {
  behind?: boolean;
  queued?: object | null;
  allowedActions?: AllowedAction[];
};

export function armedRowActions<U extends object, R extends object, D>(
  pr: Armed,
  // A confirmed conflict, or a Merge confirming or running.
  held: boolean,
  offers: {
    update(): U | null;
    renovate(): R | null;
    dependabot(): D | 'confirm' | 'requested' | null;
  },
) {
  // A queued action's chip says it was asked for.
  const usable = pr.behind && !pr.queued && !held;
  const listed = (action: ActionName) =>
    usable && findAction(pr, action) !== undefined;
  const secondary = true as const;
  const update = listed('update_branch') ? offers.update() : null;
  const renovate = listed('renovate_rebase') ? offers.renovate() : null;
  const main = listed('dependabot_rebase') ? offers.dependabot() : null;
  return {
    update,
    renovate: renovate && { ...renovate, secondary },
    // The rebase alone: Recreate stays in the pop-up.
    dependabot:
      main && main !== 'confirm' && main !== 'requested'
        ? { kind: 'single' as const, main, secondary }
        : null,
  };
}
