// What keeps a row's actions locked: the button that says why, the state maps
// a lock lives in (outliving the DOM a snapshot rebuilds), and what frees it.

import type { ActionState } from '#lib/data/wire.js';
import {
  forgeLockReason,
  isReadRow,
  type RowFacts,
  spentLimit,
} from '#lib/forge-lock.js';
import { forgeLabelOf } from '#lib/forges.js';
import type { LockInfo } from '#lib/lock-info.js';
import { type RateLimit, rateLimitReasonText } from '#lib/rate-limit.js';
import { clearStaleLocks } from '#lib/stale-locks.js';
import { cssTouchTip } from '#lib/touch-tip.js';
import { buttonEl, el } from '#lib/ui/dom.js';
import { retryFor } from './row-state.js';

export function createActionLocks({
  idScope,
  updatingLock,
  forges,
  failureShown,
  refresh,
  showError,
}: {
  // Set while the dialog's controls are being built.
  idScope: () => string;
  // The lock every action takes while the dashboard itself is updating.
  updatingLock: () => LockInfo | null;
  forges: () => Parameters<typeof forgeLockReason>[0];
  // Whether the line that explains a refused action is still on screen.
  failureShown: (actionKey: string | undefined) => boolean;
  refresh: () => Promise<unknown>;
  showError: (message: string) => void;
}) {
  // The snapshot clear, the permission-lock release and the rate-limit reset
  // all walk this one list; a map joins it by being made here.
  const stateMaps: Record<string, ActionState>[] = [];
  let reasonCounter = 0;

  function lockableMap(): Record<string, ActionState> {
    const map: Record<string, ActionState> = {};
    stateMaps.push(map);
    return map;
  }

  // An aria-disabled button with a visible, wired-up reason, not a
  // native disabled attribute or a title-only tooltip — native disabled would drop it from the tab
  // order and hide the reason from keyboard and screen-reader users.
  //
  // onRetry, when given, makes this a real clickable "Retry" instead
  // of a dead end. Left undefined for the actions that don't pass it
  // (Dependabot/Renovate), which keep today's plain disabled-button
  // behavior.
  function lockedActionButton(
    label: string,
    lock: string | LockInfo,
    requestedRetry: (() => void) | undefined = undefined,
    visibleNote: string | undefined = undefined,
    // The element that already says why, on the row (#1375): the button is
    // described by it, and prints no note or tooltip of its own.
    describedBy: string | undefined = undefined,
  ): HTMLElement {
    const { reason: reasonText, code } =
      typeof lock === 'string' ? { reason: lock, code: undefined } : lock;
    // In the dialog's footer the reason is printed, not left to a hover
    // bubble the footer's edge would clip.
    if (idScope() !== '' && visibleNote === undefined && !describedBy)
      visibleNote = '';
    const onRetry = retryFor(code, requestedRetry);
    const wrap = el('span', 'row-action-locked');
    const button = buttonEl('row-action', onRetry ? 'Retry' : label);
    button.type = 'button';
    const reasonId = describedBy ?? `action-locked-reason-${reasonCounter++}`;
    button.setAttribute('aria-describedby', reasonId);
    if (onRetry) {
      button.addEventListener('click', onRetry);
    } else {
      button.setAttribute('aria-disabled', 'true');
    }
    wrap.appendChild(button);
    if (describedBy) return wrap;
    if (visibleNote === undefined) appendTooltip(wrap, reasonText, reasonId);
    else appendNote(wrap, reasonText, reasonId, visibleNote);
    return wrap;
  }

  // The reason is the point of this button (Merge waiting on CI, #705), so
  // it's printed beside it instead of floating as a hover/focus bubble. Still
  // the aria-describedby target, so the accessible description is unchanged.
  // A second line, when given, says what happens next.
  function appendNote(
    wrap: HTMLElement,
    reasonText: string,
    reasonId: string,
    next: string,
  ): void {
    wrap.classList.add('row-action-locked-visible');
    const note = el('span', 'row-action-note');
    note.id = reasonId;
    note.appendChild(el('span', 'row-action-note-reason', reasonText));
    if (next) note.appendChild(el('span', 'row-action-note-next', next));
    wrap.appendChild(note);
  }

  function appendTooltip(
    wrap: HTMLElement,
    reasonText: string,
    reasonId: string,
  ): void {
    // Purely decorative -- the real explanation is already reachable via
    // aria-describedby regardless of whether this renders, so it never
    // gets its own accessible name (aria-hidden) or duplicates the
    // reason for a screen reader. Its only job is signaling to a
    // sighted mouse/keyboard user that hovering or focusing this button
    // reveals more: nothing about a plain greyed-out button otherwise
    // suggests that, and the reason bubble itself stays invisible until
    // that happens (row-action-reason's own opacity:0 default).
    const hint = el('span', 'row-action-locked-hint', 'i');
    hint.setAttribute('aria-hidden', 'true');
    wrap.appendChild(hint);
    const reason = el('span', 'row-action-reason', reasonText);
    reason.id = reasonId;
    reason.setAttribute('role', 'tooltip');
    wrap.appendChild(reason);
    // A finger opens the reason too, and it closes by itself (#8308).
    cssTouchTip(wrap);
  }

  // A permission refusal doesn't come from the snapshot, so a snapshot
  // can't re-derive it. It stands while the failure line that explains it
  // does, and Dismiss (or acting on the row again) frees the action (#918).
  function holdsPermissionLock(entry: ActionState): boolean {
    return (
      entry.phase === 'locked' &&
      entry.code === 'permission' &&
      failureShown(entry.fkey)
    );
  }

  // Clears every "locked for good" entry — called on every fresh snapshot, so
  // a lock only ever reflects the most recent data instead of latching until
  // a full page reload. Leaves in-flight phases ('confirming', 'merging',
  // 'queued') alone; those track a request actually in progress, not a stale
  // conclusion from a previous one.
  function clearStaleLocksOnSnapshot(): void {
    clearStaleLocks(stateMaps, holdsPermissionLock);
  }

  // Dismissing the line frees its action at once, without waiting for the
  // next snapshot to redraw the row.
  function releaseDismissedPermissionLocks(): boolean {
    let released = false;
    for (const stateMap of stateMaps) {
      for (const key of Object.keys(stateMap)) {
        const entry = stateMap[key];
        if (
          entry.phase === 'locked' &&
          entry.code === 'permission' &&
          !holdsPermissionLock(entry)
        ) {
          delete stateMap[key];
          released = true;
        }
      }
    }
    return released;
  }

  // The "Retry" click every locked merge/update-branch button has —
  // re-fetches the dashboard for real (not from a cache) so the lock
  // re-derives from current data immediately instead of waiting out the rest
  // of the poll interval.
  function retryLockedAction(): void {
    refresh().catch((err: Error) => {
      showError(`Could not refresh: ${err.message}`);
    });
  }

  // Known-doomed before ever calling the API: a
  // forge that's currently unreachable or already out of rate-limit
  // budget will fail the exact same way after a real, wasted request
  // as it would before one.
  function proactiveActionLockReason(
    row: RowFacts,
    budget: 'rest' | 'graphql' = 'rest',
  ): LockInfo | null {
    // REST's budget decides most writes (#361); arming and disarming
    // auto-merge ask for GraphQL's (#6348). An unreachable forge (#1199) or
    // an updating dashboard (#5739) draws no controls (#360, #755).
    return (
      updatingLock() ??
      forgeLockReason(forges(), row.forge, { budget, readRow: isReadRow(row) })
    );
  }

  // "<forge> API rate limit reached. Actions resume at 14:32 (in 12
  // min)." Built fresh from the latest snapshot, so a 429 from a click
  // reads the same as a budget the snapshot already showed spent (#732).
  function rateLimitedReason(
    forgeName: string,
    known?: RateLimit,
    budget: 'rest' | 'graphql' = 'rest',
  ): string {
    // Every entry of the kind, but only the budget the action spends.
    const limit = known ?? spentLimit(forges(), forgeName, { budget });
    return rateLimitReasonText(forgeLabelOf(forgeName), limit?.resetsAt);
  }

  return {
    lockableMap,
    stateMaps: () => stateMaps,
    lockedActionButton,
    clearStaleLocksOnSnapshot,
    releaseDismissedPermissionLocks,
    retryLockedAction,
    proactiveActionLockReason,
    rateLimitedReason,
  };
}
