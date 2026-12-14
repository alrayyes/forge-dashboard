// What the server says a pull request offers (#805), as carried on every
// pull request by GET /api/v1/dashboard, the stream and the refresh response
// (components.schemas.AllowedAction). A row renders only what is listed and
// holds no copy of the rules that decided it. Live state stays here, in the
// page: a rate-limited or unreachable forge, a missing token, an action
// already in flight.

import type { Retyped, Schema } from './data/api.js';

// The page's own names for its controls. A response names the bot actions
// without the bot (ApiActionName); actionName reads which bot it is.
export type ActionName =
  | 'merge'
  | 'close'
  | 'update_branch'
  | 'auto_merge'
  | 'cancel_auto_merge'
  | 'dependabot_rebase'
  | 'dependabot_recreate'
  | 'renovate_rebase'
  | 'cancel_renovate_rebase'
  | 'rerun_checks'
  | 'cancel_run';

// The schema leaves the list open; these are the names the page knows.
type ApiActionName =
  | Exclude<
      ActionName,
      | 'dependabot_rebase'
      | 'dependabot_recreate'
      | 'renovate_rebase'
      | 'cancel_renovate_rebase'
    >
  | 'bot_rebase'
  | 'bot_recreate'
  | 'cancel_bot_rebase';

// `message` is plain words, safe to show a person; `next` is what unlocks it,
// when something does.
export type Blocked = Pick<
  NonNullable<Schema<'AllowedAction'>['blocked']>,
  'code' | 'message' | 'next'
>;

export type AllowedAction = Retyped<
  'AllowedAction',
  {
    action: ApiActionName;
    blocked?: Blocked;
    // True on the one action the server wants drawn as the main button.
    // Absent on every other entry, and from a server that predates the field.
    primary?: boolean;
  }
>;

type Offering = {
  allowedActions?: AllowedAction[];
  status?: { action?: string | null } | null;
};

// The control a response's action name stands for on this pull request. Only
// Dependabot has a recreate, and it lists one beside every rebase it offers,
// so that entry is what says which bot the rebase is.
function actionName(item: Offering, action: string): ActionName {
  switch (action) {
    case 'bot_rebase':
      return item.allowedActions?.some((a) => a.action === 'bot_recreate')
        ? 'dependabot_rebase'
        : 'renovate_rebase';
    case 'bot_recreate':
      return 'dependabot_recreate';
    case 'cancel_bot_rebase':
      return 'cancel_renovate_rebase';
    default:
      return action as ActionName;
  }
}

// The entry for one action, or undefined when the server doesn't offer it.
// An action that doesn't apply is absent, not listed as blocked.
export function findAction(
  item: Offering,
  action: ActionName,
): AllowedAction | undefined {
  return item.allowedActions?.find(
    (a) => actionName(item, a.action) === action,
  );
}

// The one entry the server marked primary, under the page's name for it, or
// undefined when none is. The server guarantees at most one, never a blocked
// one, so this only reads it and holds no rule of its own. Should two ever
// arrive, the first wins; the page doesn't pick between them.
export function primaryAction(
  item: Offering,
): (Omit<AllowedAction, 'action'> & { action: ActionName }) | undefined {
  const entry = item.allowedActions?.find((a) => a.primary === true);
  return entry && { ...entry, action: actionName(item, entry.action) };
}

// The control that clears the pull request's status, if one does.
export function statusAction(item: Offering): ActionName | undefined {
  const action = item.status?.action;
  return action ? actionName(item, action) : undefined;
}
