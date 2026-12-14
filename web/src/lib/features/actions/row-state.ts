import type { ActionCode } from '#lib/action-error.js';
import { appVersion } from '#lib/app-version.js';
import { forgeHoldsArmed as forgeHolds } from '#lib/auto-merge-adapter.js';
import { prKey } from '#lib/data/pull-key.js';
import type {
  ActionState,
  PullRequestItem,
  ServerBotRequest,
  ServerUpdateRequest,
} from '#lib/data/wire.js';
import { dependabotActionKey } from '#lib/dependabot-action.js';
import type { ActionRef, BotRequest } from '#lib/feedback.js';
import { scheduledOnCopy } from '#lib/forge-copy.js';
import type { LockInfo } from '#lib/lock-info.js';
import { rowClaim } from '#lib/row-claim.js';
import { rowStateBlock } from '#lib/row-state-block.js';

export function actionRef(item: PullRequestItem): ActionRef {
  return { key: prKey(item), repo: item.repo, number: item.number };
}

// The action's context for a Copy payload. The action is the first part
// of its feedback key ("merge", "renovate", "cancel-auto-merge", …).
// A caller whose key doesn't say which command it was (Dependabot's
// Rebase and Recreate share one) names it.
export function detailsContext(
  item: PullRequestItem,
  fkey: string,
  actionName?: string,
) {
  return {
    action: actionName ?? fkey.split(':')[0],
    forge: item.forge,
    repo: item.repo,
    number: item.number,
    state: rowStateBlock(item, appVersion()),
  };
}

export function lockOf(entry: ActionState): LockInfo {
  return { reason: entry.reason ?? '', code: entry.code };
}

// Retry only for a reason waiting can fix (a 502, an unreachable forge).
// A rate limit or a missing permission can't clear by clicking, so it
// stays a greyed-out action with its own label (#732). The refusal's code
// says which, not its wording (#806).
export function retryFor(
  code: string | undefined,
  retry: (() => void) | undefined,
): (() => void) | undefined {
  return code === 'rate_limited' || code === 'permission' ? undefined : retry;
}

// A forge whose budget is spent, or that can't be reached, is read-only
// (#755, #1199): the controls that need it are not drawn at all, instead
// of greyed out on every row. One banner says so once. A lock from a
// failed click (a 429 the snapshot hadn't shown yet) still draws, with
// its reason.
export function readOnlyBecauseRateLimited(reason: LockInfo | null): boolean {
  return !rowClaim({ kind: 'action', lock: reason }).actionsOpen;
}

// The server refuses an auto-merge change with 409 not_mergeable while a
// merge of the same pull request is under way. That ends by itself, and its
// own line says to try again, so the switch stays usable instead of locking
// until the next snapshot (#6574).
export const AUTO_MERGE_BUSY: ReadonlySet<ActionCode> = new Set([
  'not_mergeable',
]);

// A refusal that passes by itself: GitHub rejects arming auto-merge
// while a non-required check is still running (#621), and the point of
// arming ahead of CI is to try again once it settles.
export const AUTO_MERGE_RETRYABLE: ReadonlySet<ActionCode> = new Set([
  'checks_pending',
  ...AUTO_MERGE_BUSY,
]);

export type ConfirmKind = 'merge' | 'close' | 'recreate';

export const splitArmKey = (armKey: string): [ConfirmKind, string] => {
  const at = armKey.indexOf(':');

  return [armKey.slice(0, at) as ConfirmKind, armKey.slice(at + 1)];
};

// What the row line needs to talk about the bot (#707).
export function botLineInfo(
  bot: 'Dependabot' | 'Renovate',
  acknowledged = false,
): BotRequest {
  return {
    bot,
    trigger: bot === 'Renovate' ? 'label' : 'comment',
    ...(acknowledged ? { acknowledged } : {}),
  };
}

// The pending button's label while a bot has the request: it names
// what was asked for (#792).
export function queuedBotLabel(rebase: boolean): string {
  return rebase ? 'Rebase requested' : 'Recreate requested';
}

// What a snapshot says about one request: the server's record and the
// key its row state is stored under.
export type SyncedRequest = {
  key: string;
  request: ServerBotRequest | ServerUpdateRequest;
};

export function botRequestOf(
  bot: ServerBotRequest['bot'],
  keyOf: (pk: string, request: ServerBotRequest) => string,
) {
  return (pr: PullRequestItem): SyncedRequest | undefined => {
    const request = pr.botRequest;
    if (!request || request.bot !== bot) return undefined;
    return { key: keyOf(prKey(pr), request), request };
  };
}

// Each pull request this app auto-merged is announced once, matched on
// forge, repository, number and merge time. The server lists them for
// ten minutes, so a reload inside that window must not say it again.
export const AUTO_MERGED_SEEN_KEY = 'forge-dashboard.auto-merged-seen';

export function cancelAutoMergeLabel(
  item: PullRequestItem,
  requesting: boolean,
): string {
  return requesting
    ? 'Cancelling auto-merge'
    : forgeHolds(item)
      ? scheduledOnCopy(item.forge).cancelLabel
      : 'Cancel auto-merge';
}

export const waiting = (entry: ActionState | undefined) =>
  entry?.phase === 'queued' || entry?.phase === 'rebasing';

// Whether a row's bot rebase has been asked for and not yet been seen: a
// Dependabot or a Renovate one. Moved out of the dashboard's script (#6994).
export function rebaseRequestedIn(
  dependabot: Record<string, ActionState | undefined>,
  renovate: Record<string, ActionState | undefined>,
): (item: PullRequestItem) => boolean {
  return (item) =>
    waiting(dependabot[dependabotActionKey(prKey(item), 'rebase')]) ||
    waiting(renovate[prKey(item)]);
}
