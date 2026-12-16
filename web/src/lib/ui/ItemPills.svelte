<script module lang="ts">
  // Which rows the reader opened. A redraw rebuilds the pills, so this
  // outlives them.
  const expanded = new Set<string>();
</script>

<script lang="ts" generics="T">
  import { flushSync, untrack } from "svelte";
  import { focusPill } from "../pill-tip.js";
  import ItemPill from "./ItemPill.svelte";
  import type { PillModel, PillRow } from "./pill-model.js";
  import { uniqueKeys } from "./unique-keys.js";

  let {
    row,
    onopen,
  }: { row: PillRow<T>; onopen: (item: T, triggerId: string) => void } =
    $props();

  let open = $state(untrack(() => expanded.has(row.expandKey)));
  let visible = $derived(open ? row.items : row.items.slice(0, row.limit));
  let rest = $derived(row.items.length - visible.length);

  // Each pill of one draw of the row is read once, whenever it comes to show.
  let read = $derived.by(() => {
    const drawn = row;
    const models = new Map<number, PillModel>();
    return (item: T, i: number) => {
      let model = models.get(i);
      if (!model) models.set(i, (model = untrack(() => drawn.pill(item))));
      return model;
    };
  });
  let pills = $derived.by(() => {
    const shown = visible.map((item, i) => ({ item, model: read(item, i) }));
    // A pill keeps the tip it was first given, so one with another tip is
    // another pill.
    const keys = uniqueKeys(
      shown.map(({ model }) =>
        JSON.stringify([model.id, model.tipped, model.title]),
      ),
    );
    return shown.map((pill, i) => ({ ...pill, key: keys[i] }));
  });

  function reveal(event: MouseEvent & { currentTarget: HTMLElement }) {
    // The count goes with the click, so hold its parent first.
    const wrap = event.currentTarget.parentElement!;
    expanded.add(row.expandKey);
    open = true;
    flushSync();
    focusPill(wrap.children[row.limit + (row.lead ? 1 : 0)] as HTMLElement);
  }
</script>

<!-- No whitespace between the pills. A pill is read once: its words come from
     the page's live state, and only the board's redraw, which hands in a new
     `row`, may change a row. Keyed, so a pill that stays keeps its button. -->
<span class="linked-prs">
  {#if row.lead}<span class="linked-pr-lead" aria-hidden="true">
      {row.lead}
    </span>{/if}{#each pills as { item, model, key } (key)}<ItemPill
      pill={model}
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
