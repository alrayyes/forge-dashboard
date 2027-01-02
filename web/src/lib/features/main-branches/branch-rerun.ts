// "Rerun failed checks" in the Main branches pipeline dialog: the branch twin of
// the pull request board's button, drawn into the dialog's controls slot. The
// request is one POST naming the repository; the forge queues the failed jobs
// and the page reads the branch's checks again shortly after, since the forge
// sends no event for the new attempt.

import {
  type ActionRequestError,
  failureDetails,
  isTransientFailure,
  readActionFailure,
} from '../../action-error';
import { copyButton } from '../../copy-details';
import type { Loose } from '../../data/api.js';
import { type ForgeLock, lockFromActionError } from '../../data/forge-lock';
import { msUntilReset } from '../../data/rate-limit';
import { goToSignIn } from '../../data/sign-in.js';
import type { FailureDetails } from '../../feedback';

// How long after the forge accepts a rerun the checks are read again: long
// enough for it to list the new attempt, short enough to feel prompt.
const REREAD_MS = 4000;
// One more read, in case the forge had not listed the new attempt by the first.
const REREAD_AGAIN_MS = 15000;

// How long a queued rerun is held, so the same rerun can't be queued twice.
const HOLD_MS = 10 * 60 * 1000;

type State =
  | { phase: 'requesting' }
  | {
      phase: 'queued';
      queuedAt: number;
      signature: string;
      // What the branch's row showed then, for the row's own read (#8423).
      rowSignature: string;
    }
  | {
      phase: 'failed';
      message: string;
      details: FailureDetails;
      // An outage or a spent rate limit passes, and the line about it is stale
      // once a lock has come and gone. A refusal (a missing permission, say)
      // is still true after one, so it stays until the next attempt.
      passes: boolean;
      // Set when the refusal was the forge having no rerun route.
      block: ForgeLock | null;
    };

export type RerunTarget = Loose<'MainBranchRerunRequest', { forge: string }>;

type Failed = Extract<State, { phase: 'failed' }>;

// The elements of one control, and the draws that need nothing but them.
function controlElements() {
  const wrap = document.createElement('div');
  wrap.className = 'pipeline-rerun';
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'row-action';
  const status = document.createElement('p');
  status.className = 'pipeline-rerun-status';
  status.setAttribute('role', 'status');
  const failureBox = document.createElement('div');
  failureBox.className = 'pipeline-rerun-failure';
  const failure = document.createElement('p');
  failure.className = 'pipeline-error';
  failure.setAttribute('role', 'alert');
  failureBox.appendChild(failure);
  wrap.append(status, failureBox);

  // Keep keyboard focus in the control when the element holding it goes: on
  // the button if it is on screen, else on the wrapper, which leaves the tab
  // order again as soon as focus moves on.
  const keepFocus = () => {
    if (button.isConnected) {
      button.focus();
      return;
    }
    wrap.tabIndex = -1;
    wrap.addEventListener('blur', () => wrap.removeAttribute('tabindex'), {
      once: true,
    });
    wrap.focus();
  };

  // Takes the button off a locked control and puts it back on an open one.
  const placeButton = (locked: boolean) => {
    if (locked) {
      // Take keyboard focus along, or it drops to the page.
      const hadFocus = document.activeElement === button;
      button.remove();
      if (hadFocus) keepFocus();
    } else if (!button.isConnected) {
      wrap.prepend(button);
      // Focus was parked on the wrapper while the button was away.
      if (document.activeElement === wrap) button.focus();
      wrap.removeAttribute('tabindex');
    }
  };

  const drawButton = (isHeld: boolean, sending: boolean) => {
    button.textContent = isHeld ? 'Rerun queued' : 'Rerun failed checks';
    // Pending, not disabled, so the button keeps focus.
    if (isHeld || sending) button.setAttribute('aria-disabled', 'true');
    else button.removeAttribute('aria-disabled');
  };

  // A live region: write only a change, or each redraw re-announces it.
  const drawStatus = (text: string) => {
    if (status.textContent !== text) status.textContent = text;
  };

  // Drawn once per failure, so a redraw keeps the Copy button's focus and
  // its "Copied" feedback.
  let shownFailure: Failed | null = null;
  const drawFailure = (failed: Failed | null) => {
    if (failed === shownFailure) return;
    shownFailure = failed;
    // Focus on the Copy button would drop to the page when it goes.
    const focused = document.activeElement;
    if (
      focused instanceof HTMLElement &&
      failureBox.contains(focused) &&
      focused !== failure
    )
      keepFocus();
    for (const extra of failureBox.querySelectorAll(
      '.pipeline-rerun-copy, .feedback-details',
    ))
      extra.remove();
    failure.textContent = failed?.message ?? '';
    failureBox.hidden = !failed;
    if (failed)
      failureBox.appendChild(
        copyButton(
          failed.details,
          'row-action row-action-outlined pipeline-rerun-copy',
        ),
      );
  };

  return { wrap, button, placeButton, drawButton, drawStatus, drawFailure };
}

// What the status line says about the rerun itself.
function progressText(isHeld: boolean, sending: boolean): string {
  if (isHeld)
    return 'The rerun is queued. This list reads the new attempt shortly and follows it.';
  return sending ? 'Queuing the rerun…' : '';
}

// The checks subject of a branch, for reading its list again.
export const branchSubject = (t: RerunTarget) => ({
  kind: 'main_branch' as const,
  forge: t.forge,
  fullName: t.fullName,
});

export type BranchRerunOptions = {
  // Reads the branch's checks again, twice, after a rerun was accepted. No webhook says the forge started the new attempt.
  onQueued?: (target: RerunTarget) => void;
  // What the branch's row shows of its CI: its commit, run and status. A
  // queued rerun is held for the row only while this stays the same.
  rowSignature?: (target: RerunTarget) => string;
  // Something a row reads (queued) changed, so the page draws it again.
  onChange?: () => void;
};

export function createBranchRerun(options: BranchRerunOptions = {}) {
  const states = new Map<string, State>();
  // The controls on screen per repository. The dialog draws its control again
  // when the checks change, so the node a click came from may be gone by the
  // time the request ends: the answer goes to whichever nodes are on screen.
  const views = new Map<string, Set<{ node: HTMLElement; sync: () => void }>>();
  // One timer per repository, set when a rerun is queued so the control redraws
  // when the hold ends even if nothing else does.
  const rereads = new Map<string, ReturnType<typeof setTimeout>[]>();
  const releases = new Map<string, ReturnType<typeof setTimeout>>();
  // One timer per repository while its forge's rate limit holds the control
  // back, so the button returns when the limit lifts even with no poll.
  const unlocks = new Map<
    string,
    { at: string; timer: ReturnType<typeof setTimeout> }
  >();
  const MAX_UNLOCK_WAIT_MS = 5 * 60 * 1000;
  const keyOf = (t: RerunTarget) => `${t.forge}\u0000${t.fullName}`;

  // A queued rerun is held until the branch's CI moves on or the hold runs out.
  const held = (t: RerunTarget, signature: string) => {
    const s = states.get(keyOf(t));
    return (
      s?.phase === 'queued' &&
      s.signature === signature &&
      Date.now() - s.queuedAt <= HOLD_MS
    );
  };

  // A queued rerun as the branch's row reads it, with no dialog open: held
  // until the row's CI moves on or the hold runs out. A pure read.
  const queued = (t: RerunTarget) => {
    const s = states.get(keyOf(t));
    return (
      s?.phase === 'queued' &&
      s.rowSignature === (options.rowSignature?.(t) ?? '') &&
      Date.now() - s.queuedAt <= HOLD_MS
    );
  };

  // Redraws every control on screen for key, and forgets the ones that left it.
  // The row reads the same state, so the page hears of the change too.
  function changed(key: string) {
    syncAll(key);
    options.onChange?.();
  }

  function syncAll(key: string) {
    const live = views.get(key);
    if (!live) return;
    for (const view of live) {
      if (!view.node.isConnected) live.delete(view);
      else view.sync();
    }
    if (live.size === 0) {
      views.delete(key);
      clearTimeout(unlocks.get(key)?.timer);
      unlocks.delete(key);
    }
  }

  async function post(t: RerunTarget): Promise<void> {
    const res = await fetch('/api/v1/main-branches/rerun-checks', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        forge: t.forge,
        fullName: t.fullName,
      } satisfies RerunTarget),
    });
    if (res.status === 401) {
      goToSignIn();
      throw new Error('session expired');
    }
    if (res.status === 204) return;
    throw await readActionFailure(res);
  }

  // Arms the redraw for when a rate limit lifts. Armed once per reset time, so
  // a redraw does not restart it. Only a rate limit says when it ends; an
  // unreachable forge is looked at again by the next poll's redraw.
  function armUnlock(key: string, at: string | undefined) {
    if (unlocks.get(key)?.at === at) return;
    clearTimeout(unlocks.get(key)?.timer);
    unlocks.delete(key);
    if (!at) return;
    // setTimeout wraps past about 24 days and would fire at once, looping;
    // the next poll arms it again anyway. A reset that passed since the lock
    // was computed: look again shortly.
    const wait = Math.min(msUntilReset(at) ?? 250, MAX_UNLOCK_WAIT_MS);
    unlocks.set(key, {
      at,
      timer: setTimeout(() => {
        unlocks.delete(key);
        syncAll(key);
      }, wait),
    });
  }

  // What a draw goes by. A forge that can't be reached or has no budget left
  // would refuse the click, so there is no button, only the reason. A forge
  // with no rerun route says so only when asked: the refusal that came back
  // stands in for the lock, with the server's sentence.
  function lockedState(key: string, forgeLock: ForgeLock | null) {
    const before = states.get(key);
    const refused = before?.phase === 'failed' ? before.block : null;
    const locked = forgeLock ?? refused;
    // Deliberate, though it writes from a draw: an outage or rate-limit
    // failure from before the lock is stale once the lock lifts, for every
    // view of this repository.
    if (locked && before?.phase === 'failed' && before.passes)
      states.delete(key);
    return { locked, state: states.get(key) };
  }

  // The control to draw above the list. `signature` says what the open checks
  // show (see runSignature) and `lock` is why the forge would refuse a rerun,
  // both read again by the caller for each draw.
  function control(
    t: RerunTarget,
    signature: () => string,
    lock: () => ForgeLock | null = () => null,
  ): HTMLElement {
    const key = keyOf(t);
    const { wrap, button, ...draw } = controlElements();

    const sync = () => {
      const isHeld = held(t, signature());
      const forgeLock = lock();
      const { locked, state } = lockedState(key, forgeLock);
      const sending = state?.phase === 'requesting';
      draw.placeButton(Boolean(locked));
      draw.drawButton(isHeld, sending);
      // The lock adds to what the status already says; it never replaces it.
      // The refusal's own sentence already shows in the failure line.
      draw.drawStatus(
        [progressText(isHeld, sending), forgeLock?.reason ?? '']
          .filter(Boolean)
          .join(' '),
      );
      armUnlock(key, locked?.resetsAt);
      draw.drawFailure(state?.phase === 'failed' ? state : null);
    };
    const view = { node: wrap, sync };
    const live = views.get(key) ?? new Set();
    views.set(key, live);
    live.add(view);

    button.addEventListener('click', () => {
      if (button.getAttribute('aria-disabled') === 'true') return;
      // A snapshot may have locked the forge since the last draw.
      if (lock()) return sync();
      const sig = signature();
      const rowSignature = options.rowSignature?.(t) ?? '';
      states.set(key, { phase: 'requesting' });
      changed(key);
      post(t)
        .then(() => {
          states.set(key, {
            phase: 'queued',
            queuedAt: Date.now(),
            signature: sig,
            rowSignature,
          });
          for (const timer of rereads.get(key) ?? []) clearTimeout(timer);
          rereads.set(
            key,
            [REREAD_MS, REREAD_AGAIN_MS].map((ms) =>
              setTimeout(() => options.onQueued?.(t), ms),
            ),
          );
          clearTimeout(releases.get(key));
          releases.set(
            key,
            // One past the hold, which `held` still counts as held at HOLD_MS.
            setTimeout(() => changed(key), HOLD_MS + 1),
          );
        })
        .catch((err: ActionRequestError) => {
          states.set(key, {
            phase: 'failed',
            message: err.message,
            block: lockFromActionError(err),
            passes: isTransientFailure(err) || err.code === 'rate_limited',
            details: failureDetails(err, {
              action: 'rerun-checks',
              forge: t.forge,
              repo: t.fullName,
            }),
          });
        })
        .finally(() => changed(key));
    });

    sync();
    return wrap;
  }

  // Draws the controls for t again, when something outside them changed.
  const redraw = (t: RerunTarget) => syncAll(keyOf(t));

  return { control, redraw, queued };
}
