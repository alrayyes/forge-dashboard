// Which Dependabot command buttons a pull request gets, and which of them are
// locked. Pure: Dashboard.svelte hands in what it knows and draws the answer.

import type { Blocked } from './allowed-actions';
import type { Retyped } from './data/api.js';
import type { LockInfo } from './lock-info';
import { rowClaim } from './row-claim';

export type DependabotAction = 'rebase' | 'recreate';

export const DEPENDABOT_ACTION_LABELS: Record<DependabotAction, string> = {
  rebase: 'Dependabot: Rebase',
  recreate: 'Dependabot: Recreate',
};

// The slice of the page's per-action state this reads.
type DependabotActionEntry = {
  phase: string;
  reason?: string;
  code?: string;
};

// The slice of the server's allowed-action entry this reads.
export type DependabotServerEntry = Retyped<
  'AllowedAction',
  { blocked?: Partial<Pick<Blocked, 'code' | 'message'>> }
>;

// Rebase and Recreate are independent actions on the same pull request, each
// with its own in-flight and locked state, so one locking can't hide the other.
export function dependabotActionKey(
  prKey: string,
  action: DependabotAction,
): string {
  return `${prKey}:${action}`;
}

// Whether a command this page sent is still waiting on Dependabot. Dependabot
// has no command to withdraw one, so while either is waiting neither is drawn:
// the wait chip says what the pull request is waiting on. A request made
// elsewhere or before a reload is covered by the server, which then lists
// neither command at all.
function dependabotCommandPending(
  prKey: string,
  states: Record<string, DependabotActionEntry>,
): boolean {
  return (['rebase', 'recreate'] as const).some((action) => {
    const phase = states[dependabotActionKey(prKey, action)]?.phase;
    return phase === 'queued' || phase === 'rebasing';
  });
}

// Why the server holds a listed command back (runs held for approval), or
// undefined.
export function dependabotServerLock(
  serverEntry: DependabotServerEntry | undefined,
): string | undefined {
  return serverEntry?.blocked?.message;
}

export type DependabotButtonInput = {
  prKey: string;
  action: DependabotAction;
  states: Record<string, DependabotActionEntry>;
  // Why Dependabot ignores this forge's credential (a GitHub App with no linked
  // account or personal token), or undefined.
  blockedReason: string | undefined;
  // Asked only when the action is idle, with the forge-wide lock below.
  serverEntry: () => DependabotServerEntry | undefined;
  // The forge-wide lock from the latest snapshot, or null. Asked only when the
  // action is idle, the one case that reads it.
  proactive: () => LockInfo | null;
  confirmingRecreate: boolean;
  // Print the reason beside a pending or proactive lock, for the menu and
  // dialog, where a hover bubble would be clipped.
  printReason: boolean;
};

export type DependabotButtonDecision =
  | { kind: 'hidden' }
  | { kind: 'confirm' }
  | { kind: 'locked'; lock: string | LockInfo; printNote: boolean }
  | { kind: 'button'; queued: boolean };

// What an idle action draws before it is a plain button, or null for the
// button.
function idleDecision(
  i: DependabotButtonInput,
): DependabotButtonDecision | null {
  const server = i.serverEntry();
  // A rate limit is the forge-wide lock's to answer: the snapshot's block
  // outlives the reset, and a spent forge draws no button (#6348).
  const pending =
    server?.blocked?.code === 'rate_limited'
      ? undefined
      : dependabotServerLock(server);
  if (pending)
    return { kind: 'locked', lock: pending, printNote: i.printReason };
  // A forge that is spent or unreachable is read-only: one banner says so,
  // and no button is drawn on every row.
  const proactive = i.proactive();
  if (!rowClaim({ kind: 'action', lock: proactive }).actionsOpen)
    return { kind: 'hidden' };
  if (proactive)
    return { kind: 'locked', lock: proactive, printNote: i.printReason };
  if (i.action === 'recreate' && i.confirmingRecreate)
    return { kind: 'confirm' };
  return null;
}

export function dependabotButtonDecision(
  i: DependabotButtonInput,
): DependabotButtonDecision {
  const entry = i.states[dependabotActionKey(i.prKey, i.action)] ?? {
    phase: 'idle',
  };

  if (i.blockedReason)
    return { kind: 'locked', lock: i.blockedReason, printNote: false };

  if (entry.phase === 'locked')
    return {
      kind: 'locked',
      lock: { reason: entry.reason ?? '', code: entry.code },
      printNote: false,
    };

  // The command this page just sent keeps its pending button until the server
  // lists the request; the other command is not drawn meanwhile.
  const sent = entry.phase === 'queued' || entry.phase === 'rebasing';
  if (!sent && dependabotCommandPending(i.prKey, i.states))
    return { kind: 'hidden' };

  if (entry.phase === 'idle') {
    const decided = idleDecision(i);
    if (decided) return decided;
  }

  return { kind: 'button', queued: sent };
}
