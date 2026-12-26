// The details dialog on a row the board lists (#6993, #5182): opening it, its
// status, footer and buttons as the board's copy of the pull request changes,
// and the Reopen that undoes a Close. The page hands over what belongs to
// other features.

import {
  type ActionRequestError,
  failureDetails,
  interpretActionFailure,
  readActionFailure,
} from '#lib/action-error.js';
import type { ActionName } from '#lib/allowed-actions.js';
import type { Loose } from '#lib/data/api.js';
import { DIALOG_ID_SCOPE, domSafeId, prKey } from '#lib/data/pull-key.js';
import { goToSignIn } from '#lib/data/sign-in.js';
import type { ClosedInDialog, PullRequestItem } from '#lib/data/wire.js';
import { detailsCache, detailsKey } from '#lib/details-cache.js';
import { chromeIsCurrent } from '#lib/dialog-chrome.js';
import type {
  ActionRef,
  FailureDetails,
  FeedbackStore,
} from '#lib/feedback.js';
import { footerOrder } from '#lib/footer-order.js';
import { forgeLabelOf } from '#lib/forges.js';
import type { StateMenu } from '#lib/issue-dialog-actions.js';
import type PullRequestDetailsDialog from '#lib/PullRequestDetailsDialog.svelte';
import type {
  DetailsChrome,
  DetailsStatus,
} from '#lib/PullRequestDetailsDialog.svelte';
import { rateLimitReasonText } from '#lib/rate-limit.js';
import { buttonEl, el, markPending } from '#lib/ui/dom.js';
import { menuFromCells } from './actions-menu.js';
import { CLOSED_AUTO_MERGE, reopenButtonId } from './dialog-values.js';
import { holdFooterFocus } from './footer-focus.js';
import {
  BLANK_COMMENT,
  composer,
  postComment,
  snackbar,
} from './pr-state-bar.js';

type Cell = (item: PullRequestItem) => HTMLElement | null;

export type BoardDialogPage = {
  dialog: () => PullRequestDetailsDialog | undefined;
  // The board's current copy of a pull request, by key.
  find: (key: string) => PullRequestItem | undefined;
  // Draws under the dialog's own button ids, not the row's.
  scoped: <T>(build: () => T) => T;
  detailsStatus: (item: PullRequestItem) => DetailsStatus;
  // The header's status chips for a pull request the reader just closed.
  drawClosedChips: (host: HTMLElement) => void;
  opened: (item: PullRequestItem, triggerId: string) => void;
  offersAutoMerge: (item: PullRequestItem) => boolean;
  chrome: {
    status: (item: PullRequestItem) => DetailsChrome['status'];
    // The per-pull-request auto-update switch, a row of the Automation card.
    option: (item: PullRequestItem) => DetailsChrome['autoUpdate'];
    autoMerge: (item: PullRequestItem) => DetailsChrome['autoMerge'];
    // The armed wait in words, for the Auto-merge row; null where none.
    armedWords: (item: PullRequestItem) => string[] | null;
    // The id of the header's Stopped reason; undefined with no Stopped chip.
    stoppedReasonId: (item: PullRequestItem) => string | undefined;
    inlineLines: (key: string) => HTMLElement | null;
    ownFailureLines: (item: PullRequestItem) => HTMLElement[];
    // A confirmed conflict: the base it is with and the files it names, which
    // leaves the footer empty and the status a red note (#7283). Null else.
    conflict: (item: PullRequestItem) => Conflict | null;
  };
  footer: {
    isSettled: (item: PullRequestItem) => boolean;
    settledBadge: Cell;
    named: (item: PullRequestItem) => [ActionName, HTMLElement | null][];
    primary: (item: PullRequestItem) => ActionName | undefined;
    // Past the named actions: queueing, cancelling a queued one, hiding.
    extras: (item: PullRequestItem) => HTMLElement[];
    // The ⋯ menu's actions in groups: the bot rebase, then Hide (#7282).
    menu: (item: PullRequestItem) => HTMLElement[][];
    close: Cell;
    // Update branch has a place of its own, outside the named actions (#8472).
    updateBranch: Cell;
    dedupeRetryButtons: (holder: HTMLElement) => void;
  };
  buttons: { settle: (drawn: boolean) => void };
  reopen: {
    feedback: FeedbackStore;
    failAction: (
      actionKey: string,
      what: string,
      reason: string,
      canRetry: boolean,
      transient?: boolean,
      details?: FailureDetails,
    ) => void;
    ref: (item: PullRequestItem) => ActionRef;
    context: (
      item: PullRequestItem,
      actionKey: string,
      action: string,
    ) => Parameters<typeof failureDetails>[1];
    rateLimitedReason: (forge: string) => string;
    restore: (item: PullRequestItem) => void;
    refresh: () => Promise<unknown>;
  };
};

type FooterCells = {
  cells: HTMLElement[];
  // What the row offers beyond the one footer action, for the ⋯ menu.
  demoted: HTMLElement[];
  // Why the footer's button is locked, drawn at the top of the body.
  notes: HTMLElement[];
};

// The one action the footer holds: Merge while the row has one, usable or
// locked and waiting. Without it, the server's primary action when the row
// has a button for it, else the rerun, else the first other action.
function pickOne(
  named: readonly (readonly [ActionName, HTMLElement | null])[],
  primary: ActionName | undefined,
  extras: readonly HTMLElement[],
): HTMLElement | null {
  const drawn = named.filter(
    (entry): entry is readonly [ActionName, HTMLElement] => entry[1] !== null,
  );
  const of = (name: ActionName | undefined) =>
    drawn.find(([action]) => action === name)?.[1];
  return (
    of('merge') ??
    of(primary) ??
    of('rerun_checks') ??
    drawn[0]?.[1] ??
    extras[0] ??
    null
  );
}

// Dependabot's Rebase and Recreate cells, bar the one picked.
function dependabotPair(
  named: readonly (readonly [ActionName, HTMLElement | null])[],
  one: HTMLElement | null,
): HTMLElement[] {
  const cells: HTMLElement[] = [];
  for (const [action, cell] of named) {
    if (!cell || cell === one) continue;
    if (action === 'dependabot_rebase' || action === 'dependabot_recreate')
      cells.push(cell);
  }
  return cells;
}

// A held Merge sits in this wrapper; one that is confirming or running doesn't.
function isLocked(cell: HTMLElement): boolean {
  const locked = '.row-action-locked';
  return cell.matches(locked) || cell.querySelector(locked) !== null;
}

// The footer's one action, and a locked Merge to drop. On a confirmed conflict
// only a Merge is offered, and only while it isn't locked: the red note is the
// locked one's reason (#7283).
function footerChoice(
  named: readonly (readonly [ActionName, HTMLElement | null])[],
  picked: HTMLElement | null,
  conflicted: boolean,
): { one: HTMLElement | null; gone: HTMLElement | null } {
  if (!conflicted) return { one: picked, gone: null };
  const merge = named.find(([action]) => action === 'merge')?.[1] ?? null;
  return merge && isLocked(merge)
    ? { one: null, gone: merge }
    : { one: merge, gone: null };
}

// Update branch goes straight after the first action, the main one. It goes
// first where it is itself the main one, and before Recreate where Dependabot
// can't rebase (#8472).
function updateLeads(
  named: readonly (readonly [ActionName, HTMLElement | null])[],
  primary: ActionName | undefined,
  one: HTMLElement | null,
): boolean {
  const of = named.find(([, cell]) => cell !== null && cell === one)?.[0];
  if (of === 'merge') return false;
  return primary === 'update_branch' || of === 'dependabot_recreate';
}

// The footer's cells: the one action and the Dependabot pair, with Update
// branch beside the first of them.
function drawFooter(
  one: HTMLElement | null,
  pair: HTMLElement[],
  update: { cell: HTMLElement | null; leads: boolean },
  dedupe: (holder: HTMLElement) => void,
): HTMLElement[] {
  const holder = el('div');
  if (one) {
    one.classList.add('details-action-primary');
    holder.appendChild(one);
  }
  for (const cell of pair) holder.appendChild(cell);
  if (update.cell) {
    const before = update.leads ? holder.children[0] : holder.children[1];
    holder.insertBefore(update.cell, before ?? null);
  }
  dedupe(holder);
  return Array.from(holder.children) as HTMLElement[];
}

// A locked button prints its reason beside itself. In the dialog that room is
// the footer's, so the words move to a note at the top of the body, keeping
// the id the button is described by.
function lockNotes(cell: HTMLElement): HTMLElement[] {
  const note = cell.querySelector<HTMLElement>('.row-action-note');
  const control = cell.querySelector<HTMLElement>('button');
  if (!note || control?.getAttribute('aria-disabled') !== 'true') return [];
  note.remove();
  note.className = 'details-lock-note-words';
  const label = (control.textContent ?? '').trim();
  const box = el('div', 'status-area details-lock-note');
  const text = el('span', 'status-area-text');
  text.append(el('span', 'status-area-message', `${label} is locked`), note);
  box.append(text);
  return [box];
}

type Conflict = {
  base: string;
  files: string[];
  // Marks the note as an earlier answer while the forge can't be asked.
  mark?: (note: HTMLElement) => HTMLElement;
};

// A confirmed conflict, as a red note at the top of the body: the reason, where
// to resolve it, and the files the forge named. The header's "Open on <forge>" button
// is the way to the forge, so the note holds no button.
function conflictNote(forge: string, conflict: Conflict): HTMLElement {
  const box = el('div', 'status-area details-conflict');
  const text = el('span', 'status-area-text');
  text.append(
    el('strong', 'status-area-message', `Conflict with ${conflict.base}`),
    el(
      'span',
      '',
      `Resolve it on ${forgeLabelOf(forge)}: tap Open on ${forgeLabelOf(forge)} above.`,
    ),
  );
  if (conflict.files.length > 0) {
    const files = el('span', 'details-conflict-files', 'Files: ');
    conflict.files.forEach((name, at) => {
      if (at > 0) files.append(', ');
      files.append(el('code', '', name));
    });
    text.append(files);
  }
  box.append(text);
  return conflict.mark?.(box) ?? box;
}

// The status the page built, then the footer's notes, in one block.
function withNotes(
  status: HTMLElement | null,
  notes: HTMLElement[],
): HTMLElement | null {
  if (notes.length === 0) return status;
  const block = el('div', 'details-notes');
  if (status) block.append(status);
  block.append(...notes);
  return block;
}

export function createBoardDialog(page: BoardDialogPage) {
  // The failure lines the row holds, and the ones this dialog's own actions add.
  function openFeedback(item: PullRequestItem): HTMLElement | null {
    const lines = page.chrome.inlineLines(prKey(item));
    const own = page.chrome.ownFailureLines(item);
    if (own.length === 0) return lines;
    const node = lines ?? el('div', 'row-feedback');
    for (const line of own) node.appendChild(line);
    return node;
  }

  // The pull request the open dialog shows, by key (#943). Null while it is
  // closed; the footer follows this pull request's row.
  let openKey: string | null = null;
  // The newest snapshot no longer has that pull request (merged, closed,
  // hidden). The list behind the dialog holds still; the dialog says so.
  let gone = false;
  let closedHere: ClosedInDialog | null = null;
  let lastSig = '';
  let lastItem: PullRequestItem | undefined;
  let switched = false;
  let headDrawn = '';
  // Close with a comment, while its field is open (#7278).
  type Composing = {
    key: string;
    text: string;
    line: string | null;
    sending: boolean;
    field: ReturnType<typeof composer>;
  };
  let composing: Composing | null = null;

  // The comment that went out, whose Close then failed or could not be pressed:
  // the user must see it was posted, so they choose Close and don't retype.
  let posted: { key: string; text: string | null } | null = null;

  // The footer's buttons. A pull request found merged or closed has nothing
  // left to do, as on the row. Past that the footer holds one action (#7283):
  // Merge, else the one the server marked primary, else the rerun, else the
  // first of the rest. What else the row offers waits in the ⋯ menu, and a
  // locked button's reason is a note at the top of the body. Close is not
  // here: a Close that may be pressed is in the menu of the header's state
  // pill (#7278), and a locked one is a note, with its reason. Update branch
  // is beside the one action, and keeps its own info button (#8472).
  // On a confirmed conflict any other action waits in the ⋯ menu.
  function footerActionCells(
    item: PullRequestItem,
    conflicted: boolean,
  ): FooterCells & {
    closeButton: HTMLButtonElement | null;
  } {
    const footer = page.footer;
    if (footer.isSettled(item)) {
      const badge = footer.settledBadge(item);
      return {
        cells: badge ? [badge] : [],
        demoted: [],
        notes: [],
        closeButton: null,
      };
    }
    const close = footer.close(item);
    const closeButton =
      close?.querySelector<HTMLButtonElement>('button.close') ?? null;
    const named = footer.named(item);
    const primary = footer.primary(item);
    const extras = footer.extras(item);
    const ordered = footerOrder(named, primary, extras, null);
    const picked = pickOne(named, primary, extras);
    const { one, gone } = footerChoice(named, picked, conflicted);
    // Dependabot's Rebase and Recreate are one pair: Recreate asks to confirm
    // in its own cell, which a menu item would press out of sight. They stay
    // beside the action that is there, until the menu can hold a confirm.
    const pair = dependabotPair(named, one);
    const demoted = ordered.cells.filter(
      (cell) => cell !== one && cell !== gone && !pair.includes(cell),
    );
    const notes = [
      ...(one ? lockNotes(one) : []),
      ...(close && !closeButton ? lockNotes(close) : []),
    ];
    const update = {
      cell: conflicted ? null : footer.updateBranch(item),
      leads: updateLeads(named, primary, one),
    };
    const cells = drawFooter(one, pair, update, (holder) =>
      footer.dedupeRetryButtons(holder),
    );
    // Any other action means the user has moved on from the comment.
    for (const cell of cells)
      cell.addEventListener('click', () => {
        posted = null;
      });
    return { cells, demoted, notes, closeButton };
  }

  const fieldId = `${DIALOG_ID_SCOPE}close-comment`;

  // After the composer goes, focus goes back to the pill that opened it.
  function focusPill() {
    requestAnimationFrame(() =>
      document.getElementById('details-state-pill')?.focus(),
    );
  }

  function endComposing() {
    composing = null;
    refresh();
    focusPill();
  }

  function openComposer(item: PullRequestItem) {
    posted = null;
    const mine: Composing = {
      key: prKey(item),
      text: '',
      line: null,
      sending: false,
      field: composer(fieldId, (text) => {
        mine.text = text;
      }),
    };
    composing = mine;
    refresh();
    mine.field.field.focus();
  }

  // Presses the footer's Close. Null when it went out, else why it could not.
  function pressClose(item: PullRequestItem): string | null {
    const cell = page.scoped(() => page.footer.close(item));
    const button = cell?.querySelector<HTMLButtonElement>('button.close');
    if (button && !button.disabled) {
      button.click();
      return null;
    }
    return (
      cell?.querySelector('.row-action-note-reason')?.textContent ||
      "it can't be closed right now"
    );
  }

  function sendComment(item: PullRequestItem, mine: Composing) {
    if (mine.sending) return;
    if (mine.text.trim() === '') {
      mine.line = BLANK_COMMENT;
      refresh();
      return;
    }
    mine.sending = true;
    mine.line = null;
    refresh();
    void postComment(item, mine.text, page.reopen.rateLimitedReason).then(
      (failure) => {
        if (composing !== mine) return;
        mine.sending = false;
        if (failure) {
          mine.line = `Couldn't post the comment: ${failure}`;
          refresh();
          return;
        }
        composing = null;
        const why = pressClose(item);
        posted = {
          key: mine.key,
          text:
            why &&
            `Comment posted, but the pull request couldn't be closed: ${why}`,
        };
        refresh();
        if (why) focusPill();
      },
    );
  }

  function composeChrome(
    item: PullRequestItem,
    mine: Composing,
  ): DetailsChrome {
    const send = buttonEl(
      'row-action details-action-primary',
      mine.sending ? 'Posting…' : 'Comment and close',
    );
    send.type = 'button';
    markPending(send, mine.sending);
    send.addEventListener('click', () => sendComment(item, mine));
    const cancel = buttonEl('row-action', 'Cancel');
    cancel.type = 'button';
    cancel.addEventListener('click', () => {
      if (!mine.sending) endComposing();
    });
    mine.field.field.readOnly = mine.sending;
    const actions: HTMLElement[] = [send, cancel];
    if (mine.line) {
      const line = el('p', 'status-area details-issue-failure', mine.line);
      line.setAttribute('role', 'alert');
      actions.unshift(line);
    }
    return {
      status: page.chrome.status(item),
      feedback: null,
      option: mine.field.node,
      actions,
    };
  }

  function openMenu(
    item: PullRequestItem,
    closeButton: HTMLButtonElement | null,
  ): StateMenu | null {
    if (!closeButton) return null;
    return {
      label: 'Open',
      alongside: true,
      items: [
        {
          id: `${DIALOG_ID_SCOPE}pull-action-close`,
          label: 'Close pull request',
          run: () => pressClose(item),
        },
        {
          id: `${DIALOG_ID_SCOPE}pull-action-comment`,
          label: 'Close with a comment',
          run: () => openComposer(item),
        },
      ],
    };
  }

  function autoMergeCard(item: PullRequestItem): DetailsChrome['autoMerge'] {
    const autoMerge = page.chrome.autoMerge(item);
    if (!autoMerge) return autoMerge;
    const describedby = page.chrome.stoppedReasonId(item);
    if (describedby) return { ...autoMerge, describedby };
    const words = page.chrome.armedWords(item);
    return words ? { ...autoMerge, words } : autoMerge;
  }

  // The failure lines, and above them what the comment did if one went out.
  function feedbackFor(item: PullRequestItem): HTMLElement | null {
    const node = openFeedback(item);
    if (posted?.key !== prKey(item)) return node;
    if (!posted.text && !node) return node;
    const said =
      posted.text ?? "Comment posted, but the pull request couldn't be closed.";
    const out = node ?? el('div', 'row-feedback');
    out.prepend(el('p', 'status-area details-issue-failure', said));
    return out;
  }

  function dialogChrome(item: PullRequestItem | undefined): DetailsChrome {
    if (!item) {
      const note = el(
        'p',
        'status-area details-gone',
        'This pull request is no longer on the board. It may have been merged, closed or hidden.',
      );
      return { status: note, feedback: null, option: null, actions: [] };
    }
    if (composing && composing.key === prKey(item))
      return composeChrome(item, composing);
    const feedbackNode = feedbackFor(item);
    const conflict = page.footer.isSettled(item)
      ? null
      : page.chrome.conflict(item);
    const footer = footerActionCells(item, conflict !== null);
    const menu = page.footer.isSettled(item) ? [] : page.footer.menu(item);
    return {
      status: conflict
        ? withNotes(
            conflictNote(item.forge, conflict),
            [page.chrome.status(item), ...footer.notes].filter(
              (node) => node !== null,
            ),
          )
        : withNotes(page.chrome.status(item), footer.notes),
      feedback: feedbackNode,
      option: null,
      autoUpdate: page.chrome.option(item),
      autoMerge: autoMergeCard(item),
      menu: menuFromCells(
        footer.demoted.length > 0 ? [footer.demoted, ...menu] : menu,
      ),
      stateMenu: openMenu(item, footer.closeButton),
      actions: footer.cells,
    };
  }

  // ---- the dialog after a Close: Reopen is the undo ----
  // Undo beats a confirm step for something reversible, and a status line
  // in the dialog (not a toast) stays put for as long as the dialog is
  // open, so a keyboard or screen reader user is never racing a timer. The
  // forge decides whether the reopen is possible, so the call is made and
  // a refusal (merged meanwhile, branch gone, no permission) is shown in
  // words with no Reopen left to press.
  function closedHeaderState(): HTMLElement {
    const state = el('div', 'details-state');
    state.setAttribute('role', 'group');
    state.setAttribute('aria-label', 'Status');
    page.drawClosedChips(state);
    return state;
  }

  function showClosed(item: PullRequestItem) {
    const key = prKey(item);
    composing = null;
    posted = null;
    closedHere = {
      key,
      item,
      phase: 'closed',
      reason: '',
      snack: { words: `Closed #${item.number}`, undo: true, error: false },
    };
    page.dialog()?.setHeaderState(closedHeaderState());
    refresh();
    document.getElementById(reopenButtonId(key))?.focus();
  }

  function closedChrome(closed: ClosedInDialog): DetailsChrome {
    const stuck = closed.phase === 'stuck';
    const status = stuck
      ? el(
          'p',
          'status-area details-closed',
          "Closed. It can't be reopened from here.",
        )
      : null;
    const snack = closed.snack;
    const lines = snack?.error ? null : page.chrome.inlineLines(closed.key);
    const actions = snack
      ? [
          snackbar(
            snack,
            {
              undo: reopenButtonId(closed.key),
              dismiss: `${DIALOG_ID_SCOPE}reopen-dismiss-${domSafeId(closed.key)}`,
            },
            closed.phase === 'reopening',
            {
              undo: () => {
                if (closed.phase === 'closed') doReopen(closed);
              },
              dismiss: () => {
                closed.snack = undefined;
                refresh();
              },
            },
          ),
        ]
      : [];
    const stateMenu: StateMenu | null =
      closed.phase === 'closed'
        ? {
            label: 'Closed',
            alongside: false,
            items: [
              {
                id: `${DIALOG_ID_SCOPE}pull-action-reopen`,
                label: 'Reopen pull request',
                run: () => doReopen(closed),
              },
            ],
          }
        : null;
    // Auto-merge is off with the pull request, and the card says so.
    const autoMerge: DetailsChrome['autoMerge'] = {
      on: false,
      busy: false,
      unavailable: CLOSED_AUTO_MERGE.reason,
      words: [CLOSED_AUTO_MERGE.words],
      press: () => {},
    };
    return {
      status,
      feedback: lines,
      option: null,
      autoMerge,
      stateMenu,
      actions,
    };
  }

  function doReopen(closed: ClosedInDialog) {
    const { item, key } = closed;
    const { feedback, failAction } = page.reopen;
    closed.phase = 'reopening';
    detailsCache.delete(
      detailsKey({
        forge: item.forge,
        repo: item.repo,
        subject: 'pull-request',
        number: item.number,
      }),
    );
    const fkey = `reopen:${key}`;
    feedback.start({
      actionKey: fkey,
      ref: page.reopen.ref(item),
      label: 'Reopen',
      kind: 'reopen',
      phase: 'working',
      inline: 'Reopening…',
      message: 'Reopening…',
      announce: 'Reopening…',
      retry: () => {
        feedback.drop(fkey);
        closed.phase = 'closed';
        doReopen(closed);
      },
    });
    refresh();

    fetch('/api/v1/pull-requests/reopen', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        forge: item.forge,
        fullName: item.repo,
        number: item.number,
      } satisfies Loose<'PullRequestActionRequest', { forge: string }>),
    })
      .then((res) => {
        if (res.status === 401) {
          goToSignIn();
          throw new Error('session expired');
        }
        if (res.status === 204) return null;
        return readActionFailure(res).then((err) => {
          throw err;
        });
      })
      .then(() => {
        feedback.update(fkey, {
          phase: 'done',
          message: 'Reopened.',
          toast: true,
          announce: 'Reopened.',
        });
        // The row returns now, where it stood, and the snapshot after
        // brings it up to date; the dialog goes back to its normal state
        // once that is in.
        page.reopen.restore(item);
        return page.reopen.refresh();
      })
      .then(() => {
        if (closedHere !== closed) return;
        closedHere = null;
        const back = page.find(key) ?? item;
        const { state } = page.detailsStatus(back);
        if (state) page.dialog()?.setHeaderState(state);
        refresh();
      })
      .catch((err: ActionRequestError) => {
        if (closedHere !== closed) return;
        const outcome = interpretActionFailure(err, (resetsAt) =>
          resetsAt
            ? rateLimitReasonText(forgeLabelOf(item.forge), resetsAt)
            : page.reopen.rateLimitedReason(item.forge),
        );
        const details = failureDetails(
          err,
          page.reopen.context(item, fkey, 'reopen'),
        );
        const said = (reason: string) => {
          closed.snack = {
            words: `Couldn't reopen #${item.number}: ${reason}`,
            undo: false,
            error: true,
          };
        };
        if (outcome.kind === 'failed') {
          closed.phase = 'closed';
          said(outcome.reason);
          failAction(
            fkey,
            'reopen',
            outcome.reason,
            true,
            outcome.transient,
            details,
          );
        } else {
          closed.phase = 'stuck';
          const reason =
            outcome.kind === 'settled'
              ? "It was merged in the meantime, so it can't be reopened."
              : outcome.reason;
          said(reason);
          failAction(fkey, 'reopen', reason, false, false, details);
        }
        refresh();
      });
  }

  // Draws the open dialog's footer area from the board's current copy of
  // its pull request. Skipped when nothing in it changed, so a poll that
  // changes another row neither redraws nor moves focus.
  function refresh() {
    const dialog = page.dialog();
    if (openKey === null || !dialog) return;
    const key = openKey;
    const item = gone ? undefined : page.find(key);
    const chrome = page.scoped(() =>
      closedHere && closedHere.key === key
        ? closedChrome(closedHere)
        : dialogChrome(item),
    );
    // The header's status group follows an update's request and its failure
    // too.
    const head =
      item && closedHere?.key !== key ? page.detailsStatus(item) : null;
    const sig = [
      // The words, not the markup: the ids in it are new at each draw.
      head?.state?.textContent,
      head?.attributes?.textContent,
      chrome.status?.outerHTML,
      chrome.feedback?.outerHTML,
      chrome.autoUpdate?.outerHTML,
      JSON.stringify(chrome.autoMerge), // drawn by the switch, not markup
      JSON.stringify([
        chrome.stateMenu?.label,
        chrome.stateMenu?.items.map((i) => i.label),
      ]),
      // The ⋯ menu's items, so a queued or locked one redraws it.
      JSON.stringify(
        (chrome.menu ?? []).map((group) =>
          group.map(({ id, label, pending, reason }) => [
            id,
            label,
            pending,
            reason,
          ]),
        ),
      ),
      ...chrome.actions.map((a) => a.outerHTML),
    ].join('\n');
    if (chromeIsCurrent({ sig: lastSig, item: lastItem }, { sig, item })) {
      page.buttons.settle(false);
      return;
    }
    lastSig = sig;
    lastItem = item;
    draw(dialog, chrome, item, head);
  }

  // Puts the new chrome in, keeping focus on the control it was on.
  function draw(
    dialog: PullRequestDetailsDialog,
    chrome: DetailsChrome,
    item: PullRequestItem | undefined,
    head: ReturnType<typeof page.detailsStatus> | null = null,
  ) {
    const restoreFocus = holdFooterFocus(dialog);
    // A switch arriving or leaving takes the chip with it.
    const header =
      item && !!chrome.autoMerge !== switched && closedHere?.key !== openKey
        ? page.detailsStatus(item)
        : null;
    switched = !!chrome.autoMerge;
    const shown = header ?? head;
    const headSig = `${shown?.state?.textContent}\n${shown?.attributes?.textContent}`;
    if (shown && (header || headSig !== headDrawn)) dialog.setStatus(shown);
    headDrawn = headSig;
    dialog.setChrome(chrome);
    page.buttons.settle(true);
    restoreFocus();
  }

  // Forgets what was drawn, so the next refresh draws it whole.
  function redraw() {
    lastSig = '';
    lastItem = undefined;
  }

  // Another kind of dialog is taking over from the board's.
  function leave() {
    openKey = null;
    gone = false;
    composing = null;
    posted = null;
    redraw();
  }

  function open(
    item: PullRequestItem,
    triggerId: string,
    fallbackFocusId = '',
    atNewestComment = false,
    atRelated = false,
  ) {
    openKey = prKey(item);
    gone = false;
    composing = null;
    posted = null;
    redraw();
    switched = page.offersAutoMerge(item);
    page.opened(item, triggerId);
    page
      .dialog()
      ?.open(
        { ...item, status: page.detailsStatus(item) },
        triggerId,
        fallbackFocusId,
        atNewestComment,
        atRelated,
      );
    refresh();
  }

  return {
    open,
    refresh,
    redraw,
    leave,
    showClosed,
    // Escape ends the comment field before it closes the dialog.
    escape: (): boolean => {
      if (!composing) return false;
      if (!composing.sending) endComposing();
      return true;
    },
    key: () => openKey,
    closedKey: () => closedHere?.key,
    setGone: (value: boolean) => {
      gone = value;
    },
    // A merged pull request has nothing left to act on or read about, so a
    // dialog open on it closes (#1927).
    closeOf: (key: string) => {
      if (openKey === key) page.dialog()?.close();
    },
    // The dialog shut. Returns the pull request it was on, if any.
    closed: () => {
      const was = openKey;
      openKey = null;
      closedHere = null;
      composing = null;
      posted = null;
      return was;
    },
  };
}
