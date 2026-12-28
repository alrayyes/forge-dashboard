// Tells the "Needs you" filter which rows are marked, and has the lists
// recounted when that changes (#8877). The notifications are read apart from
// the snapshot, so nothing else would redraw them.

import { untrack } from 'svelte';
import { setNeedsKnowledge } from '#lib/features/filters/index.js';
import { missingSentence } from '#lib/features/needs-you/index.js';
import { forgeNotices } from '#lib/forge-notices.svelte.js';

/** Returns what stops it, and forgets what the filter was told. */
export function wireNeeds(recount: () => void): () => void {
  // As the filter starts: nothing is known.
  let told = '';
  const tell = () => {
    const { readable, list } = forgeNotices;
    if (readable === undefined) return;
    const next = JSON.stringify([readable, list]);
    if (next === told) return;
    told = next;
    setNeedsKnowledge({
      marked: ({ number, ...item }) =>
        number !== undefined &&
        forgeNotices.markFor({ ...item, number }) !== null,
      unread: readable
        ? ''
        : missingSentence(['forge-notifications'], () => false, false),
    });
    recount();
  };
  const stop = $effect.root(() => {
    $effect(() => {
      // Read here so a change runs this again.
      void forgeNotices.readable;
      void forgeNotices.list;
      untrack(tell);
    });
  });
  return () => {
    stop();
    setNeedsKnowledge(undefined);
  };
}
