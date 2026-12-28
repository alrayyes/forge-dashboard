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
  const tell = (changed: () => void) => {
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
    changed();
  };
  // What another page already read is told at once, so the first draw has it.
  // A recount this early would run before the saved picks are back, and hold
  // them as not offered.
  tell(() => {});
  const stop = $effect.root(() => {
    $effect(() => {
      // Read here so a change runs this again.
      void forgeNotices.readable;
      void forgeNotices.list;
      untrack(() => tell(recount));
    });
  });
  return () => {
    stop();
    setNeedsKnowledge(undefined);
  };
}
