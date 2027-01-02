<script module lang="ts">
  // Which rows the reader unfolded. A new draw can build the pills again, so
  // this outlives them.
  const expanded = new Set<string>();
</script>

<script lang="ts">
  import { flushSync, untrack } from "svelte";
  import { focusPill } from "../../ui/pill-tip.js";
  import {
    foldSplit,
    foldToggleName,
    foldToggleText,
  } from "../../ui/related-band.js";
  import ItemPill from "../../ui/ItemPill.svelte";
  import type { PillFold } from "../../ui/pill-model.js";

  // One row of the band. The band mounts it afresh for another set of pills;
  // while the set is the same, a new draw only writes the pills.
  let { fold }: { fold: PillFold } = $props();

  const first = untrack(() => fold);
  let open = $state(expanded.has(first.key));
  const split = $derived(foldSplit(fold.pills));

  // A pill that any draw left without a tip is not described by it again: the
  // tip says the first draw's words, and the title may have moved on. Kept
  // here because a pill behind the fold is out of the page meanwhile.
  const lost = new Set<number>();
  const tipLost = $derived(
    fold.pills.map((pill, i) => {
      if (!pill.tipped) lost.add(i);
      return lost.has(i);
    }),
  );

  function toggle(event: MouseEvent & { currentTarget: HTMLElement }) {
    const wrap = event.currentTarget.parentElement!;
    open = !open;
    if (!open) {
      expanded.delete(first.key);
      return;
    }
    expanded.add(first.key);
    flushSync();
    focusPill(wrap.children[split.shown.length] as HTMLElement);
  }
</script>

<!-- No whitespace between the pills. Not keyed: a list can name one item
     twice. The toggle stays where it is and says whether the row is open. -->
<span class="linked-prs">
  {#each open ? fold.pills : split.shown as pill, i}<ItemPill
      {pill}
      born={first.pills[i]}
      tipLost={tipLost[i]}
    />{/each}{#if split.rest.length > 0}<button
      type="button"
      class="linked-pr-more related-toggle"
      aria-label={foldToggleName(split.rest.length, open, first.what)}
      aria-expanded={open}
      onclick={toggle}
    >
      {foldToggleText(split.rest.length, open)}<span
        class="related-chevron"
        aria-hidden="true"
      ></span>
    </button>{/if}
</span>
