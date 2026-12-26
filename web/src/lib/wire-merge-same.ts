// What the page wires for a same-title group's "Merge N" (#6208): the header
// asks up the list, and the confirmation is made the first time one does. The
// list's element stays for the page's life, so the listener goes with it.

import { flushSync, mount } from 'svelte';
import { prKey } from '#lib/data/pull-key.js';
import type { PullRequestItem } from '#lib/data/wire.js';
import {
  type MergeOutcome,
  MergeSameDialog,
} from '#lib/features/actions/index.js';
import type { MergeOffer } from '#lib/offers.js';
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

export function wireMergeSame(page: MergeSamePage) {
  const { root } = page;
  if (!root) return;
  let dialog: ReturnType<typeof MergeSameDialog> | undefined;

  function ask(keys: string[]) {
    if (!root) return;
    // The pull requests as they were last listed, to merge one the board has
    // since let go of the same way.
    const listed = new Map<string, PullRequestItem>();
    const read = () =>
      keys.flatMap((key) => {
        const item = page.find(key);
        if (!item) return [];
        listed.set(prKey(item), item);
        return [
          {
            key: prKey(item),
            repo: item.repo,
            number: item.number,
            head: item.headSha ?? '',
            blocker: mergeBlocker(item, page.offer(item)),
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
      merge: async (key, head) => {
        const item = page.find(key) ?? listed.get(key);
        return item ? page.merge(item, head) : { kind: 'refused' };
      },
      watch: root,
      onclosed: () => focusAfter(root, keys),
    });
  }

  root.addEventListener('merge-same-title', (event) => {
    ask((event as CustomEvent<{ keys: string[] }>).detail.keys);
  });
}
