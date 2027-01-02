import type { RunFacts } from '#lib/check-feed.js';
import { copyButton } from '#lib/copy-details.js';
import { findAction } from '#lib/data/allowed-actions.js';
import { rerunBlockedLock } from '#lib/data/forge-lock.js';
import { forgeLabelOf } from '#lib/data/forges.js';
import type { LockInfo } from '#lib/data/lock-info.js';
import { type Check, rerunnableCounts } from '#lib/data/pipeline-checks.js';
import { DIALOG_ID_SCOPE, domSafeId, prKey } from '#lib/data/pull-key.js';
import type { PullRequestItem } from '#lib/data/wire.js';
import type { PipelineDialog } from '#lib/dialogs/index.js';
import { dialogActionsKey, LockRedraw } from '#lib/dialogs/index.js';
import { pipelineTarget } from '#lib/pipeline-target.js';
import {
  foldPullRequest,
  type PullRequestFold,
  parseRunAwaitingApproval,
  snapshotOf,
} from '#lib/pr-fold.js';
import type { RerunState } from '#lib/rerun-state.js';
import type { CiPillModel } from '#lib/ui/ci-pill-model.js';
import { buttonEl, el, isPending, markPending } from '#lib/ui/dom.js';
import { repoUrlOf } from '#lib/ui/repo-url.js';
import type { createRowFolds } from './row-folds.js';

// What only the pull request board knows.
type ChecksPage = {
  dialog: () => PipelineDialog | undefined;
  pulls: () => readonly PullRequestItem[];
  paused: () => boolean;
  draw: () => void;
  folds: ReturnType<typeof createRowFolds>;
  // The pill a row draws for a fold, from features/rows, which this can't import.
  pillFor: (item: PullRequestItem, fold: PullRequestFold | null) => CiPillModel;
  // The line under the header's pill, from features/needs-you (#8058).
  notice: (
    item: PullRequestItem,
    pill: CiPillModel | null,
  ) => string | undefined;
  rerunState: Record<string, RerunState>;
  rerunQueued: (item: PullRequestItem) => boolean;
  sendRerun: (item: PullRequestItem, announce: boolean) => unknown;
  // The page's locks, from features/actions, which this can't import.
  proactiveLock: (item: PullRequestItem) => LockInfo | null;
  hiddenByRateLimit: (lock: LockInfo | null) => boolean;
  lockedButton: (label: string, lock: LockInfo) => HTMLElement;
};

// What the press will do, from the checks the dialog shows.
function rerunCountText(rerun: number, skipped: number, forgeName: string) {
  if (rerun > 0) {
    const left = skipped > 0 ? ` ${skipped} can't be rerun from here.` : '';
    return `${rerun} failed ${rerun === 1 ? 'check' : 'checks'} will rerun on ${forgeName}.${left}`;
  }
  return skipped === 1
    ? "The failed check can't be rerun from here."
    : `None of the ${skipped} failed checks can be rerun from here.`;
}

type RerunControl = {
  button: HTMLButtonElement;
  status: HTMLElement;
  failureBox: HTMLElement;
  failure: HTMLElement;
};

// Draws the control from the one rerun state the row and the details dialog
// read too, so a request still in flight or a hold survives the panel closing
// (#1941). The button is marked pending, not disabled, so it keeps focus and
// Tab still reaches it (#690).
function drawRerunState(
  { button, status, failureBox, failure }: RerunControl,
  label: string,
  held: boolean,
  state: RerunState | undefined,
) {
  const sending = state?.phase === 'requesting';
  button.textContent = held ? 'Rerun queued' : label;
  markPending(button, held || sending);
  status.textContent = held
    ? 'The new results show here after the next refresh.'
    : sending
      ? 'Queuing the rerun…'
      : '';
  for (const extra of failureBox.querySelectorAll(
    '.pipeline-rerun-copy, .feedback-details',
  ))
    extra.remove();
  if (state?.phase !== 'failed') {
    failureBox.hidden = true;
    failure.textContent = '';
    return;
  }
  failure.textContent = state.message;
  failureBox.hidden = false;
  failureBox.appendChild(
    copyButton(
      state.details,
      'row-action row-action-outlined pipeline-rerun-copy',
    ),
  );
}

// The pull request board's side of PipelineDialog: the rerun control, the live
// fold it gives the row, and the way back to the pill that opened it.
export function createPullChecks(page: ChecksPage) {
  // Which row's dialog this is. Closing it (Escape, a backdrop click or the
  // close button) moves focus back to that row's own CI pill, the same "return
  // focus to what opened it" contract every other transient UI in this file
  // honors. Not a direct element reference: a later render can replace the
  // row (it joins a stack, say), which leaves any node captured at open time
  // stale, so the pill is found again by its stable id.
  let pipelineDialogRowKey: string | null = null;
  // The newest copy of the open dialog's pull request, for the reads it makes.
  let pipelineItem: PullRequestItem | null = null;
  // The open dialog's rerun control. A board render doesn't redraw it, so a
  // request for its pull request tells it.
  let pipelineRerun: { key: string; sync: () => void } | null = null;
  // What the open dialog's controls were drawn for. They draw once per change
  // of the checks, so a change of the row or forge under them asks for one.
  const pipelineRerunLock = new LockRedraw();
  function pipelineRerunLockKey(item: PullRequestItem): string {
    return JSON.stringify([
      dialogActionsKey(item),
      page.proactiveLock(item)?.reason ?? '',
      rerunBlockedLock(item)?.reason ?? '',
    ]);
  }

  // "Rerun failed checks" (#698), shown only where the server lists
  // rerun_checks for this pull request and something actually failed. The
  // forge queues the jobs; the next refresh carries their result.
  function pipelineRerunControl(
    item: PullRequestItem,
    checks: Check[],
  ): HTMLElement | null {
    pipelineRerunLock.drawn(pipelineRerunLockKey(item));
    if (!findAction(item, 'rerun_checks')) return null;
    // The same locks as the row's cell: a spent budget or an unreachable
    // forge draws no button, one banner says why.
    const proactive = page.proactiveLock(item);
    if (page.hiddenByRateLimit(proactive)) return null;
    if (proactive) return page.lockedButton('Rerun failed checks', proactive);
    const wrap = el('div', 'pipeline-rerun');
    const noRoute = rerunBlockedLock(item);
    if (noRoute) {
      const why = el('p', 'pipeline-rerun-status');
      why.setAttribute('role', 'status');
      why.textContent = noRoute.reason;
      wrap.appendChild(why);
      return wrap;
    }
    const key = prKey(item);
    const { rerun, skipped } = rerunnableCounts(checks);
    const count = el('p', 'pipeline-rerun-count');
    count.textContent = rerunCountText(
      rerun,
      skipped,
      forgeLabelOf(item.forge),
    );
    if (rerun === 0) {
      wrap.appendChild(count);
      return wrap;
    }
    const label = `Rerun failed checks (${rerun})`;
    const button = buttonEl('row-action', label);
    button.type = 'button';
    const status = el('p', 'pipeline-rerun-status');
    status.setAttribute('role', 'status');
    // The failure sentence is the alert; Copy sits beside it, outside, so
    // it is not announced again (#1323).
    const failureBox = el('div', 'pipeline-rerun-failure');
    const failure = el('p', 'pipeline-error');
    failure.setAttribute('role', 'alert');
    failureBox.appendChild(failure);
    const sync = () =>
      drawRerunState(
        { button, status, failureBox, failure },
        label,
        page.rerunQueued(item),
        page.rerunState[key],
      );
    sync();
    pipelineRerun = { key, sync };
    button.addEventListener('click', () => {
      if (isPending(button)) return;
      void page.sendRerun(item, true);
    });
    wrap.append(count, button, status, failureBox);
    return wrap;
  }

  // Draws the row's pill from the dialog's jobs once they say something
  // other than the pill already shows. The whole board is drawn again, and
  // only when the fold changed, so a dialog that re-lists the same jobs does
  // not redraw the board.
  function showLiveFold(
    item: PullRequestItem,
    checks: Check[],
    runs: RunFacts[],
  ) {
    const fold = foldPullRequest(
      parseRunAwaitingApproval(item.runAwaitingApproval),
      checks,
      runs,
    );
    if (page.folds.setLive(fold ? { key: prKey(item), fold } : null))
      page.draw();
  }

  function open(opened: PullRequestItem, opener?: HTMLElement) {
    // The pull request dialog's header is drawn once, so its pill hands over
    // the pull request as it was then. The checks show it as it is now.
    const key = prKey(opened);
    const item = page.pulls().find((p) => prKey(p) === key) ?? opened;
    const pipelineDialog = page.dialog();
    if (!pipelineDialog) return;
    pipelineDialogRowKey = prKey(item);
    pipelineItem = item;
    pipelineRerunLock.reset();
    pipelineDialog.open({
      // The job list is detail a row doesn't show until the dialog is opened
      // for it: the stream sends it for as long as the dialog follows it.
      ...pipelineTarget({
        forge: item.forge,
        fullName: item.repo,
        number: item.number,
        headBranch: item.headBranch,
        crossRepository: item.crossRepository,
      }),
      paused: page.paused,
      notice: (pill) => page.notice(pipelineItem ?? item, pill),
      // The row's own pill, read from the jobs the dialog lists, held-for-
      // approval runs included.
      pill: (checks, runs) => {
        const now = pipelineItem ?? item;
        return page.pillFor(
          now,
          foldPullRequest(
            parseRunAwaitingApproval(now.runAwaitingApproval),
            checks,
            runs,
          ),
        );
      },
      controls: (failed, checks, runs) => {
        showLiveFold(item, checks, runs);
        return failed && pipelineItem
          ? pipelineRerunControl(pipelineItem, checks)
          : null;
      },
      approve: {
        forge: item.forge,
        fullName: item.repo,
        number: item.number,
        repoUrl: repoUrlOf(item.url) ?? item.url,
        base: item.baseBranch,
      },
      // Cancel run is offered while the server lists cancel_run for the row,
      // which it does for a pull request whose CI is running.
      cancel: {
        forge: item.forge,
        fullName: item.repo,
        allowed: () =>
          pipelineItem !== null &&
          findAction(pipelineItem, 'cancel_run') !== undefined,
      },
      // renderPRBoard() draws the board again first, which can replace the
      // row, so the refocus has to find the pill by its stable id.
      onClose: () => {
        const rowKey = pipelineDialogRowKey;
        const closing = pipelineItem ?? item;
        pipelineDialogRowKey = null;
        pipelineItem = null;
        page.folds.keep(snapshotOf(closing));
        page.folds.setLive(null);
        pipelineRerunLock.reset();
        page.draw();
        // The row's Approve button takes the focus back while it is still
        // there; once the run is approved it is gone and the pill takes it.
        if (opener?.isConnected) {
          opener.focus();
        } else if (rowKey) {
          // Opened from the pull request's dialog, focus goes back to the
          // pill there; otherwise to the row's.
          const id = `pipeline-trigger-${domSafeId(rowKey)}`;
          (
            document.getElementById(`${DIALOG_ID_SCOPE}${id}`) ??
            document.getElementById(id)
          )?.focus();
        }
      },
    });
  }

  // The open pipeline panel gets its checks from the stream; this keeps its
  // pull request and the controls that read the row current.
  function follow() {
    if (!pipelineDialogRowKey) return;
    const now = page.pulls().find((p) => prKey(p) === pipelineDialogRowKey);
    pipelineItem = now ?? null;
    const key = now ? pipelineRerunLockKey(now) : 'gone';
    if (pipelineRerunLock.changed(key)) page.dialog()?.redrawControls();
  }

  return {
    open,
    follow,
    syncRerun(key: string) {
      if (pipelineRerun?.key === key) pipelineRerun.sync();
    },
  };
}
