// The pieces of the pull request dialog's state pill menu (#7278): the
// snackbar under a Close, the comment field of Close with a comment, and the
// call that posts the comment. The issue dialog has the same pieces in
// issue-dialog-actions.ts.

import {
  type ActionRequestError,
  interpretActionFailure,
  readActionFailure,
} from '#lib/action-error.js';
import type { Loose } from '#lib/data/api.js';
import { goToSignIn } from '#lib/data/sign-in.js';
import type { ClosedInDialog, PullRequestItem } from '#lib/data/wire.js';
import { buttonEl, el, markPending } from '#lib/ui/dom.js';

export const BLANK_COMMENT =
  'Write a comment first, or choose Close pull request to close it without one.';

type Snack = NonNullable<ClosedInDialog['snack']>;

// Words, an Undo that stays until it is used, and a × that dismisses it.
export function snackbar(
  snack: Snack,
  ids: { undo: string; dismiss: string },
  pending: boolean,
  on: { undo: () => void; dismiss: () => void },
): HTMLElement {
  const bar = el(
    'div',
    snack.error ? 'issue-snackbar error' : 'issue-snackbar',
  );
  const words = el('span', 'issue-snackbar-words', snack.words);
  if (snack.error) words.setAttribute('role', 'alert');
  bar.appendChild(words);
  if (snack.undo) {
    const undo = buttonEl('issue-snackbar-action', 'Undo');
    undo.type = 'button';
    undo.id = ids.undo;
    markPending(undo, pending);
    undo.addEventListener('click', on.undo);
    bar.appendChild(undo);
  }
  const dismiss = buttonEl('issue-snackbar-dismiss', '×');
  dismiss.type = 'button';
  dismiss.id = ids.dismiss;
  dismiss.setAttribute('aria-label', 'Dismiss');
  dismiss.addEventListener('click', on.dismiss);
  bar.appendChild(dismiss);
  return bar;
}

// Built once per comment, so what was typed survives a redraw.
export function composer(id: string, onInput: (text: string) => void) {
  const wrap = el('div', 'issue-comment-option');
  const label = el('label', 'issue-comment-label', 'Comment');
  label.setAttribute('for', id);
  const field = el('textarea', 'issue-comment-field') as HTMLTextAreaElement;
  field.id = id;
  field.rows = 4;
  field.addEventListener('input', () => onInput(field.value));
  wrap.append(label, field);
  return { node: wrap, field };
}

// The pull request's conversation takes a comment through the issues call,
// on both forges, so no call of its own is needed. Resolves to why it failed,
// or null when it was posted.
export async function postComment(
  item: PullRequestItem,
  body: string,
  rateLimitedReason: (forge: string) => string,
): Promise<string | null> {
  try {
    const res = await fetch('/api/v1/issues/comment', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        forge: item.forge,
        fullName: item.repo,
        number: item.number,
        body,
      } satisfies Loose<'IssueCommentRequest', { forge: string }>),
    });
    if (res.status === 401) {
      goToSignIn();
      return 'Your session expired.';
    }
    if (res.ok) return null;
    throw await readActionFailure(res);
  } catch (e) {
    const outcome = interpretActionFailure(e as ActionRequestError, () =>
      rateLimitedReason(item.forge),
    );
    return outcome.kind === 'settled' ? outcome.message : outcome.reason;
  }
}
