// Rerun failed checks as a request: the one flow behind the details dialog's
// button, the pipeline panel's and the header's bulk run. It owns the rerun
// state, and the failure lines of the actions the feedback store doesn't hold:
// a rerun, a Hide and a change to the automatic update.

import { copyButton } from '#lib/copy-details.js';
import { prKey } from '#lib/data/pull-key.js';
import type { PullRequestItem } from '#lib/data/wire.js';
import { type FailedRequest, failureDetails } from '#lib/failure-details.js';
import type { FailureDetails } from '#lib/feedback.js';
import type { RerunState } from '#lib/rerun-state.js';
import { buttonEl, el } from '#lib/ui/dom.js';
import { createRerunCells, type RerunCellsPage } from './rerun-cells.js';
import { detailsContext } from './row-state.js';

export type RerunRunPage = Pick<
  RerunCellsPage,
  'holdMs' | 'proactiveLock' | 'blockedLock' | 'lockedButton'
> & {
  pulls: () => PullRequestItem[];
  post: (item: PullRequestItem) => Promise<void>;
  markSent: (key: string) => void;
  redraw: (key: string) => void;
  /** A failure line was dismissed. */
  dismissed: () => void;
  announce: (message: string) => void;
};

export function createRerunRun(page: RerunRunPage) {
  const state: Record<string, RerunState> = {};
  // A Hide that failed while the dialog was open: the page's own status line
  // is behind the modal, so the dialog shows and speaks it itself.
  const hideFailures: Record<string, string> = {};
  // A change to a pull request's automatic update that the server refused.
  const autoUpdateFailures: Record<string, string> = {};

  const live = (item: PullRequestItem) =>
    page.pulls().find((p) => prKey(p) === prKey(item));

  const { queued, cell } = createRerunCells({
    state,
    holdMs: page.holdMs,
    live,
    proactiveLock: page.proactiveLock,
    blockedLock: page.blockedLock,
    lockedButton: page.lockedButton,
    send: (item, fromRow) => void send(item, fromRow),
  });

  // Marks the row as requesting before it asks, so no control offers it again
  // meanwhile. Resolves with the refusal's message, or null once the forge
  // queued it. The bulk run passes announce=false and speaks once at the end.
  function send(
    item: PullRequestItem,
    announce: boolean,
  ): Promise<string | null> {
    const key = prKey(item);
    page.markSent(key);
    state[key] = { phase: 'requesting' };
    page.redraw(key);
    return page
      .post(item)
      .then(() => {
        state[key] = {
          phase: 'queued',
          queuedAt: Date.now(),
          updatedAt: live(item)?.updatedAt ?? item.updatedAt,
        };
        if (announce)
          page.announce(
            'Rerun queued. The new results show after the next refresh.',
          );
        return null;
      })
      .catch((err: FailedRequest & { code?: string }) => {
        if (announce)
          page.announce(`Couldn't rerun the checks: ${err.message}`);
        state[key] = {
          phase: 'failed',
          message: err.message,
          code: err.code,
          details: failureDetails(err, detailsContext(item, 'rerun-checks')),
        };
        return err.message;
      })
      .finally(() => page.redraw(key));
  }

  // Forgets rerun state for pull requests no longer listed, and holds that
  // have been released. Run on each snapshot.
  function evict() {
    for (const key of Object.keys(state)) {
      const item = page.pulls().find((p) => prKey(p) === key);
      if (!item || (state[key].phase === 'queued' && !queued(item)))
        delete state[key];
    }
  }

  // The dialog closed: its failure lines go. A rerun that is queued or still
  // being asked for outlives it.
  function close(key: string) {
    if (state[key]?.phase === 'failed') delete state[key];
    delete hideFailures[key];
    delete autoUpdateFailures[key];
  }

  // The same line as any other action's failure. Visible text only: it was
  // announced once when it happened.
  function line(
    item: PullRequestItem,
    text: string,
    details: FailureDetails | undefined,
    forget: () => void,
  ): HTMLElement {
    const row = el('div', 'row-feedback-line');
    row.dataset.phase = 'failed';
    row.appendChild(el('span', 'row-feedback-text', text));
    if (details)
      row.appendChild(
        copyButton(details, 'row-action row-action-outlined row-feedback-copy'),
      );
    const dismiss = buttonEl(
      'row-action row-action-outlined row-feedback-dismiss',
      'Dismiss',
    );
    dismiss.type = 'button';
    dismiss.setAttribute(
      'aria-label',
      `Dismiss failure for ${item.repo}#${item.number}`,
    );
    dismiss.addEventListener('click', () => {
      forget();
      page.dismissed();
    });
    row.appendChild(dismiss);
    return row;
  }

  // A refused rerun's line, which the list's row draws too.
  function rerunLines(
    key: string,
    item = page.pulls().find((p) => prKey(p) === key),
  ): HTMLElement[] {
    const rerun = state[key];
    if (rerun?.phase !== 'failed' || !item) return [];
    return [
      line(
        item,
        `Failed: couldn't rerun the checks: ${rerun.message}`,
        rerun.details,
        () => delete state[key],
      ),
    ];
  }

  function failureLines(item: PullRequestItem): HTMLElement[] {
    const key = prKey(item);
    const lines = rerunLines(key, item);
    for (const failures of [autoUpdateFailures, hideFailures])
      if (failures[key])
        lines.push(
          line(item, failures[key], undefined, () => delete failures[key]),
        );
    return lines;
  }

  return {
    state,
    hideFailures,
    autoUpdateFailures,
    queued,
    cell,
    send,
    evict,
    close,
    failureLines,
    rerunLines,
  };
}
