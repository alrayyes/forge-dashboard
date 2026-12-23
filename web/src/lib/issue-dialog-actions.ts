// The issue dialog's Close, Close with a comment and Reopen. They live in the
// menu of the header's state pill (#7278), so a rare, destructive button takes
// no footer room. A close asks for no confirmation: a snackbar offers Undo and
// stays until dismissed. The comment field and a half that failed are drawn in
// the footer. A comment posts first and the close second, so when one half
// fails the dialog says which half happened and offers only the other, and
// nothing is posted twice.
import {
  type ActionRequestError,
  interpretActionFailure,
  NETWORK_FAILURE,
  readActionFailure,
} from './action-error';
import type { Loose } from './data/api.js';
import { goToSignIn } from './data/sign-in.js';
import type { LockInfo } from './lock-info';
import type { DetailsChrome } from './PullRequestDetailsDialog.svelte';
import { rowClaim } from './row-claim';
import type { AttrIconName } from './ui/attr-chip-model.js';

// readOnly: the board does not track the repository, so the dialog only shows
// the issue and offers nothing that writes to the forge.
// unread: the board does not list the item, so it may be closed or a pull
// request. Nothing that writes is offered until a read says (#5089).
export type IssueTarget = {
  forge: string;
  repo: string;
  number: number;
  readOnly?: boolean;
  unread?: boolean;
};

// The item the footer acts on. All unset only while there is none, when nothing
// is sent.
type Target = {
  forge: string | undefined;
  fullName: string | undefined;
  number: number | undefined;
};

export type IssueActionsHost = {
  // Draws the footer area. Synchronous: this finds its new nodes by id.
  render(chrome: DetailsChrome): void;
  // The state shown in the dialog's header.
  showClosed(closed: boolean): void;
  // Reads the dashboard again, so the list and the dialog's own details follow.
  refresh(): void;
  announce(text: string): void;
  // Why the forge can't be written to right now, from the last snapshot.
  forgeLock(forge: string): LockInfo | null;
  rateLimitReason(forge: string, resetsAt: string | undefined): string;
  forgeLabel(forge: string): string;
};

// An entry of the state pill's menu, and the menu itself. No menu means a pill
// that opens nothing.
// icon: drawn before the label, decoration only; the issue menu has them, the
// pull request menu does not (#8256).
export type StateItem = {
  id: string;
  label: string;
  icon?: AttrIconName;
  run: () => void;
};
// alongside: the header's own status chips stay beside the pill, as a pull
// request's CI and merge state do.
export type StateMenu = {
  label: 'Open' | 'Closed';
  items: StateItem[];
  alongside?: boolean;
};

type Reason = 'completed' | 'not_planned';

type Phase = 'idle' | 'composing' | 'working' | 'closed' | 'reopening';

type Retry = 'comment' | 'close' | 'reopen';

const BLANK_COMMENT =
  'Write a comment first, or choose Close issue to close it without one.';

// How long after a close of ours a read saying "open" is not believed: a
// forge can answer from a copy that has not caught up yet.
const SETTLE_MS = 15_000;

const ID = {
  close: 'issue-action-close',
  completed: 'issue-action-completed',
  notPlanned: 'issue-action-not-planned',
  undo: 'issue-action-undo',
  dismiss: 'issue-action-dismiss',
  pill: 'details-state-pill',
  comment: 'issue-action-comment',
  field: 'issue-action-field',
  send: 'issue-action-send',
  retry: 'issue-action-retry',
  reopen: 'issue-action-reopen',
  lock: 'issue-action-lock',
};

function node<T extends HTMLElement>(
  tag: string,
  className = '',
  text = '',
): T {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (text) e.textContent = text;
  return e as T;
}

function button(
  id: string,
  label: string,
  className = 'row-action',
  onClick?: () => void,
): HTMLButtonElement {
  const b = node<HTMLButtonElement>('button', className, label);
  b.type = 'button';
  b.id = id;
  if (onClick) b.addEventListener('click', onClick);
  return b;
}

function post(path: string, body: Record<string, unknown>): Promise<void> {
  return fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify(body),
  }).then(
    (res) => {
      if (res.status === 401) {
        goToSignIn();
        throw new Error('session expired');
      }
      if (res.ok) return;
      return readActionFailure(res).then((err) => {
        throw err;
      });
    },
    () => {
      const err: ActionRequestError = new Error(NETWORK_FAILURE);
      throw err;
    },
  );
}

export function createIssueActions(host: IssueActionsHost) {
  let target: IssueTarget | null = null;
  let session = 0;
  let phase: Phase = 'idle';
  let text = '';
  let commentPosted = false;
  // Whether the attempt in hand carries a comment, for a retry to repeat it.
  let withNote = false;
  let closedAt = 0;
  let failure: { line: string; retry?: Retry } | null = null;
  let locked: string | null = null;
  // Whether the forge records why an issue closed, from the dialog's read.
  let reasons = false;
  let closeReason: Reason | undefined;
  // What the snackbar says, until its × is pressed.
  let snack: { words: string; undo: boolean; error: boolean } | null = null;

  const ref = (): Loose<'IssueActionRequest', Target> => ({
    forge: target?.forge,
    fullName: target?.repo,
    number: target?.number,
  });

  function lockReason(): string | null {
    if (locked) return locked;
    if (!target || phase === 'closed' || phase === 'reopening') return null;
    const lock = host.forgeLock(target.forge);
    return lock &&
      (lock.code === 'permission' ||
        !rowClaim({ kind: 'action', lock }).actionsOpen)
      ? lock.reason
      : null;
  }

  function feedbackLine(): HTMLElement | null {
    if (!failure) return null;
    const p = node('p', 'status-area details-issue-failure', failure.line);
    p.setAttribute('role', 'alert');
    return p;
  }

  function lockedNote(reason: string): HTMLElement {
    const note = node('p', 'row-action-note', reason);
    note.id = ID.lock;
    return note;
  }

  function snackbar(): HTMLElement[] {
    if (!snack) return [];
    const bar = node(
      'div',
      snack.error ? 'issue-snackbar error' : 'issue-snackbar',
    );
    const words = node('span', 'issue-snackbar-words', snack.words);
    if (snack.error) words.setAttribute('role', 'alert');
    bar.appendChild(words);
    if (snack.undo)
      bar.appendChild(
        button(ID.undo, 'Undo', 'issue-snackbar-action', () => {
          if (phase === 'closed') void reopenNow();
        }),
      );
    const dismiss = button(ID.dismiss, '×', 'issue-snackbar-dismiss', () => {
      snack = null;
      draw(ID.pill);
    });
    dismiss.setAttribute('aria-label', 'Dismiss');
    bar.appendChild(dismiss);
    return [bar];
  }

  function composer(): HTMLElement {
    const wrap = node('div', 'issue-comment-option');
    const label = node<HTMLLabelElement>(
      'label',
      'issue-comment-label',
      'Comment',
    );
    label.htmlFor = ID.field;
    const field = node<HTMLTextAreaElement>('textarea', 'issue-comment-field');
    field.id = ID.field;
    field.rows = 4;
    field.value = text;
    field.readOnly = phase === 'working';
    field.addEventListener('input', () => {
      text = field.value;
    });
    wrap.append(label, field);
    return wrap;
  }

  // What every state of the footer shows above its buttons.
  type Head = Pick<DetailsChrome, 'status' | 'feedback'>;

  const working = (words: string) =>
    node('p', 'status-area details-closed', words);

  // A half that failed: only that half is offered again.
  function retryChrome(head: Head, half: Retry): DetailsChrome {
    const retry = button(
      ID.retry,
      half === 'comment' ? 'Retry comment' : 'Retry close',
      'row-action details-action-primary',
      () => void run(withNote),
    );
    const keepField = withNote && !commentPosted;
    return {
      ...head,
      option: keepField ? composer() : null,
      actions: [retry],
    };
  }

  function composeChrome(head: Head): DetailsChrome {
    const working = phase === 'working';
    const send = button(
      ID.send,
      working ? 'Closing…' : 'Comment and close',
      'row-action details-action-primary',
      () => {
        if (phase === 'composing') void run(true);
      },
    );
    if (working) send.setAttribute('aria-disabled', 'true');
    const cancel = button(ID.comment, 'Cancel', 'row-action cancel', () =>
      drop(ID.pill),
    );
    return {
      ...head,
      option: composer(),
      actions: working ? [send] : [send, cancel],
    };
  }

  function closeItem(id: string, label: string, reason?: Reason): StateItem {
    return {
      id,
      label,
      icon: reason === 'not_planned' ? 'not-planned' : 'check-circle',
      run: () => {
        closeReason = reason;
        failure = null;
        snack = null;
        void run(false);
      },
    };
  }

  function openItems(): StateItem[] {
    const comment = {
      id: ID.comment,
      label: 'Close with a comment',
      icon: 'comment' as const,
      run: () => {
        closeReason = undefined;
        failure = null;
        snack = null;
        phase = 'composing';
        draw(ID.field);
      },
    };
    if (!reasons) return [closeItem(ID.close, 'Close issue'), comment];
    return [
      closeItem(ID.completed, 'Close as completed', 'completed'),
      closeItem(ID.notPlanned, 'Close as not planned', 'not_planned'),
      comment,
    ];
  }

  const empty = (head: Head): DetailsChrome => ({
    ...head,
    stateMenu: null,
    option: null,
    actions: snackbar(),
  });

  function openChrome(head: Head, reason: string | null): DetailsChrome {
    if (reason)
      return { ...empty(head), actions: [lockedNote(reason), ...snackbar()] };
    if (failure?.retry && failure.retry !== 'reopen')
      return retryChrome(head, failure.retry);
    if (phase === 'composing' || (phase === 'working' && withNote))
      return composeChrome(head);
    if (phase === 'working')
      return empty({ ...head, status: working('Closing…') });
    return { ...empty(head), stateMenu: { label: 'Open', items: openItems() } };
  }

  function closedChrome(head: Head, reason: string | null): DetailsChrome {
    if (reason)
      return { ...empty(head), actions: [lockedNote(reason), ...snackbar()] };
    if (phase === 'reopening')
      return empty({ ...head, status: working('Reopening…') });
    const reopen = {
      id: ID.reopen,
      label: 'Reopen issue',
      icon: 'reopen' as const,
      run: () => void reopenNow(),
    };
    return { ...empty(head), stateMenu: { label: 'Closed', items: [reopen] } };
  }

  const isClosed = () => phase === 'closed' || phase === 'reopening';

  function chrome(): DetailsChrome {
    if (target?.readOnly || target?.unread)
      return {
        status: null,
        feedback: null,
        stateMenu: null,
        option: null,
        actions: [],
      };
    const head: Head = { status: null, feedback: feedbackLine() };
    const reason = lockReason();
    return isClosed() ? closedChrome(head, reason) : openChrome(head, reason);
  }

  function draw(focusId = '') {
    host.render(chrome());
    if (focusId) document.getElementById(focusId)?.focus();
  }

  // A comment that was posted belongs to the attempt that is being dropped.
  function forgetAttempt() {
    commentPosted = false;
    withNote = false;
  }

  function drop(focusId: string) {
    phase = 'idle';
    failure = null;
    forgetAttempt();
    text = text.trim() === '' ? '' : text;
    draw(focusId);
  }

  // The sentence a refusal is shown as, and whether it locks the buttons.
  function refusal(
    err: ActionRequestError,
    forge: string,
  ): { reason: string; locks: boolean } {
    const outcome = interpretActionFailure(err, (resetsAt) =>
      host.rateLimitReason(forge, resetsAt),
    );
    if (outcome.kind === 'settled')
      return { reason: outcome.message, locks: false };
    return { reason: outcome.reason, locks: outcome.kind === 'locked' };
  }

  function halfLine(half: Retry): string {
    if (half === 'comment')
      return 'Your comment was not posted. The issue is still open.';
    if (commentPosted)
      return 'Your comment was posted. The issue is still open.';
    return "Couldn't close the issue.";
  }

  function lockedBy(reason: string, half: Retry) {
    locked = reason;
    snack = null;
    failure =
      half === 'close' && commentPosted ? { line: halfLine(half) } : null;
    host.announce(`Couldn't change the issue: ${reason}`);
    draw();
  }

  function refused(err: ActionRequestError, half: Retry) {
    if (!target) return;
    const { reason, locks } = refusal(err, target.forge);
    const retryPhase = withNote ? 'composing' : 'idle';
    phase = half === 'reopen' ? 'closed' : retryPhase;
    if (locks) {
      lockedBy(reason, half);
      return;
    }
    if (half === 'reopen') {
      failure = null;
      const words = `Couldn't reopen #${target.number}: ${reason}`;
      snack = { words, undo: false, error: true };
      host.announce(words);
      draw(ID.pill);
      return;
    }
    failure = {
      line: `${halfLine(half)} ${reason}`,
      retry: half,
    };
    host.announce(failure.line);
    draw(ID.retry);
  }

  const closeBody = () => ({
    ...ref(),
    ...(closeReason && { reason: closeReason }),
  });

  // The close, with the comment first when one was asked for and is not yet
  // posted. A retry after a posted comment skips it.
  async function run(withComment: boolean) {
    if (!target) return;
    const mine = session;
    withNote = withComment;
    if (withComment && !commentPosted && text.trim() === '') {
      failure = { line: BLANK_COMMENT };
      phase = 'composing';
      draw(ID.field);
      return;
    }
    failure = null;
    snack = null;
    phase = 'working';
    draw();
    if (withComment && !commentPosted && !(await postComment(mine))) return;
    try {
      await post('/api/v1/issues/close', closeBody());
    } catch (e) {
      if (mine === session) refused(e as ActionRequestError, 'close');
      return;
    }
    if (mine !== session) return;
    closed();
  }

  // Whether the comment went through, so the close may follow.
  async function postComment(mine: number): Promise<boolean> {
    try {
      await post('/api/v1/issues/comment', {
        ...ref(),
        body: text,
      } satisfies Loose<'IssueCommentRequest', Target>);
    } catch (e) {
      if (mine === session) refused(e as ActionRequestError, 'comment');
      return false;
    }
    commentPosted = true;
    return true;
  }

  function closed() {
    if (!target) return;
    commentPosted = false;
    text = '';
    closedAt = Date.now();
    phase = 'closed';
    host.showClosed(true);
    snack = { words: `Closed #${target.number}`, undo: true, error: false };
    draw(ID.undo);
    host.announce(`${target.repo}#${target.number}: Closed. Undo is below.`);
    host.refresh();
  }

  async function reopenNow() {
    if (!target) return;
    const mine = session;
    failure = null;
    snack = null;
    phase = 'reopening';
    draw();
    try {
      await post('/api/v1/issues/reopen', ref());
    } catch (e) {
      if (mine === session) refused(e as ActionRequestError, 'reopen');
      return;
    }
    if (mine !== session) return;
    closedAt = 0;
    phase = 'idle';
    host.showClosed(false);
    draw(ID.pill);
    host.announce(`${target.repo}#${target.number}: Reopened.`);
    host.refresh();
  }

  // A read found the issue closed: the attempt in hand is moot, unless its
  // own request is still out.
  function readClosed() {
    if (phase === 'working' || isClosed()) return;
    phase = 'closed';
    failure = null;
    text = '';
    forgetAttempt();
    draw();
  }

  // A read found it open. Returns whether that is believed.
  function readOpen(first: boolean): boolean {
    if (!isClosed()) {
      if (first) draw();
      return true;
    }
    if (Date.now() - closedAt < SETTLE_MS) return false;
    phase = 'idle';
    snack = null;
    draw();
    return true;
  }

  return {
    // A new dialog on this issue.
    open(next: IssueTarget) {
      session++;
      target = next;
      phase = 'idle';
      text = '';
      commentPosted = false;
      withNote = false;
      closedAt = 0;
      failure = null;
      locked = null;
      reasons = false;
      closeReason = undefined;
      snack = null;
      draw();
    },
    // The dialog's read says whether a close can record a reason.
    closeReasons(supported: boolean) {
      if (supported === reasons) return;
      reasons = supported;
      if (target && phase === 'idle') draw();
    },
    // The dialog closed: forget it, and let an in-flight request end quietly.
    dispose() {
      session++;
      target = null;
      phase = 'idle';
    },
    // Escape ends the comment field before it closes the dialog.
    escape(): boolean {
      if (phase === 'composing') {
        text = '';
        drop(ID.pill);
        return true;
      }
      return false;
    },
    // What the dialog's own read of the forge says. Returns whether the header
    // should follow it: an "open" right after our own close is not believed.
    forgeState(closed: boolean): boolean {
      if (!target) return true;
      const first = target.unread === true;
      if (first) target = { ...target, unread: false };
      if (!closed) return readOpen(first);
      readClosed();
      return true;
    },
  };
}
