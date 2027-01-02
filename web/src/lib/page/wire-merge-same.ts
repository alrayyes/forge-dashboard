// What the page wires for a same-title group's "Merge N" (#6208): the header
// asks up the list, and the confirmation is made the first time one does. The
// list's element stays for the page's life, so the listener goes with it.

import { flushSync, mount } from 'svelte';
import { findAction } from '#lib/data/allowed-actions.js';
import type { MergeOffer } from '#lib/data/offers.js';
import { prKey } from '#lib/data/pull-key.js';
import type { PullRequestItem } from '#lib/data/wire.js';
import {
  type MemberOutcome,
  type MergeOutcome,
  MergeSameDialog,
} from '#lib/features/actions/index.js';
import { mergeBlocker } from '#lib/same-title.js';

export type MergeSamePage = {
  root: HTMLElement | null;
  find: (key: string) => PullRequestItem | undefined;
  /** The Merge the row offers now, or null where it has none. */
  offer: (item: PullRequestItem) => MergeOffer | null;
  merge: (item: PullRequestItem, head: string) => Promise<MergeOutcome>;
};

// The dialog's opener left with its row: the first member still shown, else
// the list.
function focusAfter(root: HTMLElement, keys: string[]) {
  for (const row of root.querySelectorAll<HTMLElement>('.row[data-pr-key]')) {
    if (!keys.includes(row.dataset.prKey ?? '')) continue;
    row.querySelector<HTMLElement>('[id^="details-trigger-"]')?.focus();
    return;
  }
  root.tabIndex = -1;
  root.focus();
}

// Why this pull request can't be merged now, or null when it can. An armed row
// draws no Merge, so it says why in its own words.
function blockerOf(page: MergeSamePage, item: PullRequestItem): string | null {
  if (findAction(item, 'cancel_auto_merge')) return 'auto-merge is on';
  return mergeBlocker(item, page.offer(item));
}

// A member's turn can come long after the confirm, so it is read again: only
// what is still as the dialog showed it is sent.
function mergeIfStill(
  page: MergeSamePage,
  key: string,
  head: string,
): Promise<MemberOutcome> {
  const item = page.find(key);
  const skip = (reason: string) =>
    Promise.resolve<MemberOutcome>({ kind: 'skipped', reason });
  if (!item) return skip('no longer open');
  const reason =
    blockerOf(page, item) ??
    (item.headSha === head ? null : 'the branch changed');
  return reason === null ? page.merge(item, head) : skip(reason);
}

export function wireMergeSame(page: MergeSamePage) {
  const { root } = page;
  if (!root) return;
  let dialog: ReturnType<typeof MergeSameDialog> | undefined;

  function ask(keys: string[]) {
    if (!root) return;
    const read = () =>
      keys.flatMap((key) => {
        const item = page.find(key);
        if (!item) return [];
        return [
          {
            key: prKey(item),
            repo: item.repo,
            number: item.number,
            head: item.headSha ?? '',
            blocker: blockerOf(page, item),
          },
        ];
      });
    const first = page.find(keys[0] ?? '');
    if (!first) return;
    dialog ??= mount(MergeSameDialog, {
      target: root.parentElement ?? document.body,
    });
    flushSync();
    dialog.open({
      title: first.title,
      read,
      merge: (key, head) => mergeIfStill(page, key, head),
      watch: root,
      onclosed: () => focusAfter(root, keys),
    });
  }

  root.addEventListener('merge-same-title', (event) => {
    ask((event as CustomEvent<{ keys: string[] }>).detail.keys);
  });
}
