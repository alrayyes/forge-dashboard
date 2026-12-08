// What can be queued for a rate limit's reset on a pull request that is behind:
// an action the server offers, open or blocked only by that limit, which it
// still accepts queued (#6348).

import { type AllowedAction, findAction } from './allowed-actions';

export function queueableAction(item: {
  behind?: boolean;
  allowedActions?: AllowedAction[];
}) {
  if (!item.behind) return null;
  for (const action of [
    'update_branch',
    'dependabot_rebase',
    'renovate_rebase',
  ] as const) {
    const offered = findAction(item, action);
    if (
      offered &&
      (!offered.blocked || offered.blocked.code === 'rate_limited')
    )
      return action;
  }
  return null;
}
