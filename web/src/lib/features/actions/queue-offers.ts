// The offer to queue a safe action for the rate limit reset, the request that
// queues it and the one that cancels it. The page owns the cancel state, the
// locks, the words and the redraw; what this decides is when a row gets an
// offer, what it says, and what a press asks the server for.
import { readActionFailure } from '#lib/action-error.js';
import type { Loose } from '#lib/data/api.js';
import { goToSignIn } from '#lib/data/sign-in.js';
import type { PullRequestItem, QueuedActionItem } from '#lib/data/wire.js';
import type { LockInfo } from '#lib/lock-info.js';
import { formatTime } from '#lib/time.svelte.js';

type QueuedAction = QueuedActionItem['action'];

export type QueueOfferShape = { label: string; send: () => Promise<boolean> };

export type QueueOffersPage = {
  cancels: {
    live: <Q extends { id: string }>(q: Q | null | undefined) => Q | null;
    run: (id: string) => Promise<boolean>;
  };
  /** Why the row's actions are locked now, null for open. */
  lock: (item: PullRequestItem) => LockInfo | null;
  /** The row's host is not known to be down. */
  actionsOpen: (item: PullRequestItem) => boolean;
  /** What can be queued on this row, if anything. */
  queueable: (item: PullRequestItem) => QueuedAction | null;
  verbs: Record<QueuedAction, string>;
  labels: Record<QueuedAction, string>;
  /** The sentence for a queued action's state. */
  text: (q: QueuedActionItem) => string;
  announce: (text: string) => void;
  showError: (text: string) => void;
  refresh: (keepFocus?: boolean) => Promise<unknown>;
  /** Defaults to the sign-in redirect. */
  signIn?: () => void;
};

export function createQueueOffers(page: QueueOffersPage) {
  // The offer to queue at the reset, or null.
  function offer(item: PullRequestItem): QueueOfferShape | null {
    if (page.cancels.live(item.queued)) return null;
    // Only while the forge's REST budget is spent: with budget left the
    // direct button is there, and there is nothing to wait for.
    const lock = page.lock(item);
    if (lock?.code !== 'rate_limited') return null;
    // With a host of this kind down, the row may be on that host, and a
    // queued action would wait for a reset that doesn't bring it back.
    if (!page.actionsOpen(item)) return null;
    const action = page.queueable(item);
    if (!action) return null;
    const resets = lock.resetsAt ?? '';
    return {
      label: `Queue ${page.verbs[action]} for ${formatTime(resets)}`,
      send: () => forReset(item, action),
    };
  }

  // The pop-up's button; a row draws its own from the same offer.
  function cell<E>(
    item: PullRequestItem,
    draw: (offer: QueueOfferShape) => E,
  ): E | null {
    const o = offer(item);
    return o ? draw(o) : null;
  }

  // The request alone: the row's queued action, or a thrown refusal.
  function post(
    item: PullRequestItem,
    action: QueuedAction,
  ): Promise<QueuedActionItem> {
    return fetch('/api/v1/queued-actions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        // A queued bot rebase is asked for without naming the bot, which the
        // server reads off the pull request.
        action: action === 'update_branch' ? action : 'bot_rebase',
        forge: item.forge,
        fullName: item.repo,
        number: item.number,
      } satisfies Loose<'QueuedActionRequest', { forge: string }>),
    }).then((res) => {
      if (res.status === 401) {
        (page.signIn ?? goToSignIn)();
        throw new Error('session expired');
      }
      if (res.status === 201 || res.status === 200) return res.json();
      return readActionFailure(res).then((err) => {
        throw err;
      });
    });
  }

  const failed = (item: PullRequestItem, action: QueuedAction, err: Error) => {
    page.showError(
      `Couldn't queue the ${page.verbs[action]} for ${item.repo}#${item.number}: ${err.message}`,
    );
    return false;
  };

  // Resolves to whether the server queued it; a failure has been said.
  function forReset(
    item: PullRequestItem,
    action: QueuedAction,
  ): Promise<boolean> {
    return post(item, action)
      .then((q) => {
        page.announce(`${page.text(q)} for ${item.repo}#${item.number}.`);
        return page.refresh(true);
      })
      .then(() => true)
      .catch((err: Error) => failed(item, action, err));
  }

  // A bulk run's held rows, one after another: a refusal is said on its row,
  // and the page says how many were queued and refreshes once, after the last,
  // rather than once per row. One answer per row, false where it wasn't queued.
  async function forResets(
    rows: { item: PullRequestItem; action: QueuedAction }[],
  ): Promise<boolean[]> {
    const answers: boolean[] = [];
    for (const { item, action } of rows)
      answers.push(
        offer(item)
          ? await post(item, action).then(
              () => true,
              (err: Error) => failed(item, action, err),
            )
          : false,
      );
    const queued = answers.filter(Boolean).length;
    if (queued > 0) {
      page.announce(`${queued} queued for the rate limit reset.`);
      await page.refresh(true).catch(() => {});
    }
    return answers;
  }

  function cancel(q: QueuedActionItem): Promise<unknown> {
    return page.cancels.run(q.id).then(
      (sent) => {
        if (!sent) return;
        page.announce(
          q.status === 'queued'
            ? `Cancelled ${page.labels[q.action]} for ${q.fullName}#${q.number}.`
            : 'Cleared.',
        );
        // The DELETE answered. A refresh that fails is not a failed cancel.
        return page.refresh().catch(() => {});
      },
      (err: Error) =>
        page.showError(`Couldn't cancel the queued action: ${err.message}`),
    );
  }

  return { offer, cell, forReset, forResets, cancel };
}
