// Whether a forge would only refuse a write: it can't be reached, or the
// budget the write spends is gone. The pull request board and the Main
// branches page lock a control on this, with the same wording, instead of
// letting a click fail.

import {
  type ActionName,
  type AllowedAction,
  findAction,
} from './allowed-actions';
import type { Retyped, Schema } from './data/api.js';
import { isReconnecting, isUnreachable } from './forge-starting';
import { forgeLabelOf } from './forges';
import {
  budgetNamed,
  isRateLimited,
  type RateLimit,
  type RateLimitBudget,
  rateLimitReasonText,
} from './rate-limit';

// The part of a forge's health this reads; the dashboard's and the Main
// branches responses both carry entries of this shape.
export type ForgeHealthEntry = Pick<Schema<'ForgeHealth'>, 'reachable'> &
  Partial<
    Pick<
      Schema<'ForgeHealth'>,
      | 'starting'
      | 'startingReason'
      | 'cause'
      | 'rowsReadAt'
      | 'staleSince'
      | 'rateLimits'
      | 'errorKind'
      | 'actionLock'
      | 'capabilities'
    >
  > &
  Retyped<'ForgeHealth', { forge: string }>;

export type ForgeLock = {
  code:
    | 'forge_unreachable'
    | 'forge_starting'
    | 'rate_limited'
    | 'rate_limit_refused'
    | 'rerun_unsupported';
  reason: string;
  // When a rate limit lifts, so a caller can look again then.
  resetsAt?: string;
};

function startingLock(health: ForgeHealthEntry): ForgeLock | null {
  if (health.starting)
    return {
      code: 'forge_starting',
      reason: isReconnecting(health)
        ? 'Still reading this forge again.'
        : 'Still loading from this forge since the app started.',
    };
  // Slow with nothing read before: its lack of rows says nothing yet.
  if (health.cause === 'slow' && !health.rowsReadAt)
    return {
      code: 'forge_starting',
      reason: 'Still waiting for the first answer from this forge.',
    };
  return null;
}

function unreachableLock(health: ForgeHealthEntry): ForgeLock {
  return {
    code: 'forge_unreachable',
    reason:
      health.errorKind === 'rate_limited'
        ? "This forge's rate limit stopped the last read, so this waits for the next one."
        : "This forge can't be reached right now.",
  };
}

// A refresh the forge refused for its rate limit, reporting the budgets: the
// forge answered, so only a spent budget locks anything (#6348).
export function wasRefused(health: {
  reachable?: boolean;
  errorKind?: string;
  rateLimits?: readonly unknown[];
}): boolean {
  return (
    isUnreachable(health) &&
    health.errorKind === 'rate_limited' &&
    !!health.rateLimits?.length
  );
}

// A row read after a full refresh that failed for an unknown reason is not
// locked by that failure (#6364). Only a server that sends actionLock says so.
function readSince(health: ForgeHealthEntry, readRow: boolean): boolean {
  return readRow && health.errorKind === 'unknown' && !!health.actionLock;
}

function spentLock(
  health: ForgeHealthEntry,
  resetsAt: string,
  now: number,
): ForgeLock {
  return {
    code: 'rate_limited',
    reason: rateLimitReasonText(forgeLabelOf(health.forge), resetsAt, now),
    resetsAt,
  };
}

// What the server's own action lock means for one budget.
function lockedBy(
  health: ForgeHealthEntry,
  lock: NonNullable<ForgeHealthEntry['actionLock']>,
  budget: 'rest' | 'graphql',
  spent: RateLimitBudget | undefined,
  now: number,
): ForgeLock | null {
  // One action stands for each budget: auto-merge is the one that may
  // spend GraphQL. The server's list says which of them are locked.
  const action = budget === 'graphql' ? 'auto_merge' : 'merge';
  if (lock.scope !== 'all' && !lock.actions.includes(action)) return null;
  if (lock.code !== 'rate_limited') return unreachableLock(health);
  const resetsAt = spent?.resetsAt ?? lock.resetsAt ?? '';
  const lifted = spent
    ? !isRateLimited(spent, now)
    : Date.parse(resetsAt) <= now;
  return lifted ? null : spentLock(health, resetsAt, now);
}

function lockOf(
  health: ForgeHealthEntry,
  budget: 'rest' | 'graphql',
  now: number,
  readRow: boolean,
): ForgeLock | null {
  const starting = startingLock(health);
  if (starting) return starting;
  const spent = budgetNamed(health, budget);
  const read = readSince(health, readRow);
  const lock = read ? undefined : health.actionLock;
  if (lock) return lockedBy(health, lock, budget, spent, now);
  if (!read && isUnreachable(health) && !wasRefused(health))
    return unreachableLock(health);
  return isRateLimited(spent, now)
    ? spentLock(health, spent.resetsAt, now)
    : null;
}

// The REST budget of the first host of a forge kind that reported one, which is
// the budget a bulk action's writes spend.
export function restBudgetOf(
  forges: readonly { forge: string; rateLimits?: readonly RateLimitBudget[] }[],
  forge: string,
): RateLimitBudget | undefined {
  return forges
    .filter((f) => f.forge === forge)
    .map((f) => budgetNamed(f, 'rest'))
    .find((b) => b !== undefined);
}

// `budget` is the one the write spends; `now` is for a caller that already
// holds the clock.
export type LockOptions = {
  budget?: 'rest' | 'graphql';
  now?: number;
  // The row asking was read by the server since the last full refresh.
  readRow?: boolean;
};

// What a lock reads of a row.
export type RowFacts = {
  forge: string;
  allowedActions?: AllowedAction[];
  status?: { code?: string } | null;
};

// Whether the server holds no part of this row to be an earlier answer.
export function isReadRow(row: Omit<RowFacts, 'forge'>): boolean {
  return (
    !!row.allowedActions?.length &&
    row.status?.code !== 'forge_unreachable' &&
    !row.allowedActions.some((a) => a.blocked?.code === 'forge_unreachable')
  );
}

// A row names its forge kind, not the host, so with several entries of one
// kind the control is locked only when every one of them would refuse it.
export function forgeLockReason(
  forges: readonly ForgeHealthEntry[] | undefined,
  forge: string,
  { now = Date.now(), budget = 'rest', readRow = false }: LockOptions = {},
): ForgeLock | null {
  const locks = (forges ?? [])
    .filter((f) => f.forge === forge)
    .map((f) => lockOf(f, budget, now, readRow));
  if (locks.length === 0 || locks.some((l) => l === null)) return null;
  // All of them refuse. The one to report is the rate limit that lifts first,
  // since that is when a host frees up; unreachable hosts have no such time.
  const limited = locks
    .filter((l): l is ForgeLock => l?.resetsAt !== undefined)
    .sort(
      (a, b) => Date.parse(a.resetsAt ?? '') - Date.parse(b.resetsAt ?? ''),
    );
  return limited[0] ?? locks[0];
}

// What the facts a row reports (behind, checks, merge state, auto-merge) are
// judged by: a lock when any host of the kind can't be asked, since a row names
// its kind, not its host, and may be one of that host's earlier answers. Unlike
// forgeLockReason a spent budget is not here: it says nothing about the age of
// the rows. A refused refresh leaves the rows old and the actions open, and a
// host that can't be asked at all is reported before it. Hand the lock to
// rowClaim with the since-time (#3994).
export function carriedOverLock(
  forges: readonly ForgeHealthEntry[] | undefined,
  forge: string,
  { readRow = false }: Pick<LockOptions, 'readRow'> = {},
): { lock: ForgeLock; staleSince?: string } | null {
  let refused: { lock: ForgeLock; staleSince?: string } | null = null;
  for (const h of forges ?? []) {
    if (h.forge !== forge) continue;
    const starting = startingLock(h);
    if (starting) return { lock: starting, staleSince: h.staleSince };
    if (!isUnreachable(h) || readSince(h, readRow)) continue;
    if (!wasRefused(h))
      return { lock: unreachableLock(h), staleSince: h.staleSince };
    refused ??= {
      lock: {
        code: 'rate_limit_refused',
        reason: "The forge's rate limit refused the last read.",
      },
      staleSince: h.staleSince,
    };
  }
  return refused;
}

// The first limit of one budget that is still ahead among the hosts of a
// kind, for the wording of a refusal that came without its own reset time.
// Only the budget the action spends counts: a GraphQL reset says nothing
// about a REST refusal.
export function spentLimit(
  forges: readonly ForgeHealthEntry[] | undefined,
  forge: string,
  { budget, now = Date.now() }: LockOptions & { budget: 'rest' | 'graphql' },
): RateLimit | undefined {
  const limits = (forges ?? [])
    .filter((f) => f.forge === forge)
    .map((f) => budgetNamed(f, budget));
  // One the snapshot grades spent wins. Failing that, the refusal itself says
  // the budget is gone and the snapshot is behind, so a reset still ahead is
  // the best answer there is.
  return (
    limits.find((l): l is RateLimitBudget => isRateLimited(l, now)) ??
    limits.find(
      (l): l is RateLimitBudget => !!l && Date.parse(l.resetsAt) > now,
    )
  );
}

// The forge-wide blocks the server writes onto a pull request's own actions
// (#5241): the credential can't send Dependabot commands, or the forge has no
// rerun route. Only these two codes count. A code this page doesn't know, or
// `forge_unreachable` (which the forge-health lock above reports), is not one
// of them, so an unknown answer blocks nothing.
type BlockableItem = { forge: string; allowedActions?: AllowedAction[] };

function blockMessage(
  item: { allowedActions?: AllowedAction[] },
  actions: readonly ActionName[],
  code: string,
): string | undefined {
  for (const name of actions) {
    const blocked = findAction(item, name)?.blocked;
    if (blocked?.code === code) return blocked.message || undefined;
  }
  return undefined;
}

// Why Dependabot commands are refused for this pull request, or nothing.
export function dependabotBlockedReason(
  item: BlockableItem,
): string | undefined {
  return blockMessage(
    item,
    ['dependabot_rebase', 'dependabot_recreate'],
    'dependabot_unavailable',
  );
}

// The same block for a screen with no pull request of its own (the
// repositories settings): the forge's own entry lists it under `blocks`,
// whether or not a Dependabot row is on the board and whether or not the forge
// answers, because it follows the credential. `blocks` is read tolerantly:
// absent or empty is no block, and a code this page doesn't know never locks.
// Returns the server's message (possibly empty), or undefined for no block.
export function dependabotBlockedForForge(
  forges: readonly BlockedForge[] | undefined,
  forge: string,
): string | undefined {
  for (const entry of forges ?? []) {
    if (entry.forge !== forge) continue;
    for (const block of entry.blocks ?? []) {
      if (block?.code === 'dependabot_unavailable') return block.message ?? '';
    }
  }
  return undefined;
}

type WireBlock = NonNullable<Schema<'ForgeHealth'>['blocks']>[number];
type ForgeBlock = Pick<WireBlock, 'code'> & Partial<Pick<WireBlock, 'message'>>;

/** A forge's entry as far as its blocks are read. */
export type BlockedForge = Retyped<
  'ForgeHealth',
  { forge: string; blocks?: readonly ForgeBlock[] }
>;

// The lock for a rerun on a forge with no rerun route, or nothing. Not part of
// forgeLockReason: only the rerun controls ask it.
export function rerunBlockedLock(item: BlockableItem): ForgeLock | null {
  const reason = blockMessage(item, ['rerun_checks'], 'rerun_unsupported');
  return reason ? { code: 'rerun_unsupported', reason } : null;
}

// A refusal that carries the rerun block code, for a screen that has no pull
// request to read the block from (the Main branches page).
export function lockFromActionError(error: {
  code?: string;
  message: string;
}): ForgeLock | null {
  return error.code === 'rerun_unsupported' && error.message
    ? { code: 'rerun_unsupported', reason: error.message }
    : null;
}
