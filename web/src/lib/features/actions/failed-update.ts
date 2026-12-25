// The line a row says when its last automatic branch update failed, with the
// Retry that sends it again. Whether it failed, and why, is the server's
// answer (autoUpdate.failure); this only draws it and asks.
import { type ActionRequestError, NETWORK_FAILURE } from '#lib/action-error.js';
import { prKey } from '#lib/data/pull-key.js';
import type { PullRequestItem } from '#lib/data/wire.js';
import { buttonEl, el } from '#lib/ui/dom.js';

// The server tries in the background. Where nothing comes of it (the forge is
// rate limited, say), the button is given back after this long.
const ANSWER_WAIT_MS = 60_000;

type Asked = {
  /** The failure Retry was pressed on: a new one answers it. */
  failedAt: string;
  at: number;
  refused?: string;
};

export function createFailedUpdate(page: {
  pulls: () => PullRequestItem[];
  post: (item: PullRequestItem) => Promise<unknown>;
  /** What a row's line says has changed: look at the rows again. */
  changed: () => void;
  announce: (message: string) => void;
}) {
  const asked: Record<string, Asked> = {};

  const failureOf = (item: PullRequestItem) =>
    item.autoUpdate?.enabled ? item.autoUpdate.failure : undefined;

  function retry(item: PullRequestItem, failedAt: string) {
    const key = prKey(item);
    const mine: Asked = { failedAt, at: Date.now() };
    asked[key] = mine;
    page.changed();
    const ref = `${item.repo}#${item.number}`;
    page.post(item).then(
      () => page.announce(`Trying the automatic update of ${ref} again.`),
      (err: ActionRequestError) => {
        // No status: nothing answered, and the browser's string says nothing.
        mine.refused = err.status === undefined ? NETWORK_FAILURE : err.message;
        page.announce(
          `Couldn't retry the automatic update of ${ref}: ${mine.refused}`,
        );
        page.changed();
      },
    );
  }

  function line(item: PullRequestItem, reason: string, failedAt: string) {
    const last = asked[prKey(item)];
    const current = last?.failedAt === failedAt ? last : undefined;
    const busy =
      !!current &&
      current.refused === undefined &&
      Date.now() - current.at < ANSWER_WAIT_MS;
    const refused = current?.refused
      ? ` Couldn't retry: ${current.refused}`
      : '';

    const row = el('div', 'row-feedback-line');
    row.dataset.phase = 'failed';
    row.appendChild(
      el(
        'span',
        'row-feedback-text',
        `The last automatic update failed. ${reason}${refused}`,
      ),
    );
    const button = buttonEl(
      'row-action row-action-outlined row-feedback-retry',
      busy ? 'Retrying…' : 'Retry',
    );
    button.type = 'button';
    button.dataset.focusSlot = 'retry-auto-update';
    button.setAttribute(
      'aria-label',
      `${busy ? 'Retrying' : 'Retry'} the automatic update of ${item.repo}#${item.number}`,
    );
    // aria-disabled, so it keeps the focus of the person who pressed it.
    if (busy) button.setAttribute('aria-disabled', 'true');
    button.addEventListener('click', () => {
      if (!busy) retry(item, failedAt);
    });
    row.appendChild(button);
    return row;
  }

  function lines(key: string): HTMLElement[] {
    const item = page.pulls().find((p) => prKey(p) === key);
    const failure = item && failureOf(item);
    if (!item || !failure) return [];
    return [line(item, failure.reason, failure.failedAt)];
  }

  return { lines };
}
