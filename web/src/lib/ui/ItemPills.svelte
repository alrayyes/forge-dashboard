<script lang="ts" generics="T">
  import { untrack } from "svelte";
  import ItemPill from "./ItemPill.svelte";
  import { type PillModel, type PillRow, shownPills } from "./pill-model.js";
  import { uniqueKeys } from "./unique-keys.js";

  let {
    rows,
    onopen,
    onmore,
    moreName,
  }: {
    rows: PillRow<T>[];
    onopen: (item: T, triggerId: string) => void;
    /** Opens the item's dialog at its Related band. */
    onmore?: (triggerId: string) => void;
    /** What the "+N" button says it opens, from the count it hides. */
    moreName?: (count: number) => string;
  } = $props();

  // Each pill of one draw of the rows is read once, whenever it comes to show.
  let read = $derived.by(() => {
    const drawn = rows;
    const models = new Map<string, PillModel>();
    return (group: number, item: T, i: number) => {
      const at = group + ":" + i;
      let model = models.get(at);
      if (!model) {
        model = untrack(() => drawn[group].pill(item));
        models.set(at, model);
      }
      return model;
    };
  });

  // The first few numbers across the groups, and every one a search matched,
  // each group's lead word once.
  let kept = $derived(shownPills(rows));
  let groups = $derived.by(() => {
    const shown = [];
    for (const [g, row] of rows.entries()) {
      const items = kept[g];
      if (items.length === 0) continue;
      const pills = items.map((item, i) => ({
        item,
        model: read(g, item, i),
      }));
      // A pill keeps the tip it was first given, so one with another tip is
      // another pill.
      const keys = uniqueKeys(
        pills.map(({ model }) =>
          JSON.stringify([model.id, model.tipped, model.title]),
        ),
      );
      shown.push({
        key: row.key,
        lead: row.lead,
        tone: row.tone,
        pills: pills.map((pill, i) => ({ ...pill, key: keys[i] })),
      });
    }
    return shown;
  });
  let total = $derived(rows.reduce((sum, row) => sum + row.items.length, 0));
  let rest = $derived(total - kept.flat().length);
</script>

<!-- A lead word and its first number are one unit, so they wrap together.
     No whitespace between the nodes. A pill is read once: its words come from
     the page's live state, and only the board's redraw, which hands in a new
     `rows`, may change a row. Keyed, so a pill that stays keeps its button. -->
{#snippet pill(item: T, model: PillModel)}<ItemPill
    pill={model}
    onopen={(id) => onopen(item, id)}
  />{/snippet}
{#if groups.length > 0}<span class="linked-prs">
    {#each groups as group (group.key)}<span class="linked-pr-unit">
        <span class="linked-pr-lead {group.tone}" aria-hidden="true">
          {group.lead}
        </span>{#each group.pills.slice(0, 1) as { item, model, key } (key)}{@render pill(
            item,
            model,
          )}{/each}
      </span>{#each group.pills.slice(1) as { item, model, key } (key)}{@render pill(
          item,
          model,
        )}{/each}{/each}{#if rest > 0 && onmore}<button
        type="button"
        class="linked-pr-more"
        aria-label={moreName?.(rest) ?? `${rest} more, open the related list`}
        id={"related-more-" + rows[0].key}
        onclick={(e) => onmore(e.currentTarget.id)}
      >
        +{rest}
      </button>{/if}
  </span>{/if}
