<script module lang="ts">
  // Which rows the reader opened. A redraw rebuilds the pills, so this
  // outlives them.
  const expanded = new Set<string>();
</script>

<script lang="ts" generics="T">
  import { flushSync, untrack } from "svelte";
  import { focusPill } from "../pill-tip.js";
  import ItemPill from "./ItemPill.svelte";
  import type { PillRow } from "./pill-model.js";

  let {
    row,
    onopen,
  }: { row: PillRow<T>; onopen: (item: T, triggerId: string) => void } =
    $props();

  let open = $state(untrack(() => expanded.has(row.expandKey)));
  let visible = $derived(open ? row.items : row.items.slice(0, row.limit));
  let rest = $derived(row.items.length - visible.length);

  function reveal(event: MouseEvent & { currentTarget: HTMLElement }) {
    // The count goes with the click, so hold its parent first.
    const wrap = event.currentTarget.parentElement!;
    expanded.add(row.expandKey);
    open = true;
    flushSync();
    focusPill(wrap.children[row.limit] as HTMLElement);
  }
</script>

<!-- No whitespace between the pills. Not keyed: a list can name one item twice.
     A pill is read once: its words come from the page's live state, and only
     the board's redraw may change a row. -->
<span class="linked-prs">
  {#each visible as item}<ItemPill
      pill={untrack(() => row.pill(item))}
      onopen={(id) => onopen(item, id)}
    />{/each}{#if rest > 0}<button
      type="button"
      class="linked-pr-more"
      aria-label={row.moreName(rest)}
      onclick={reveal}
    >
      {rest} more
    </button>{/if}
</span>
