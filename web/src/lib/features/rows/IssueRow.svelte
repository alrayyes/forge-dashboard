<script lang="ts" generics="T">
  // An issue row: the row element, with the key live updates find it by, and
  // in it the repository, the title with its labels and linked pull requests,
  // the author and times, and the arrow. No text between the elements, as the
  // row's grid and flex cells expect.
  import type { ComponentProps } from "svelte";
  import ItemPills from "#lib/ui/ItemPills.svelte";
  import type { PillRow } from "#lib/ui/pill-model.js";
  import AuthorAndTimes from "./AuthorAndTimes.svelte";
  import MilestoneChip from "./MilestoneChip.svelte";
  import RepositoryCell from "./RepositoryCell.svelte";
  import type { RowFields } from "./row-fields.js";
  import TitleAndLabels from "./TitleAndLabels.svelte";

  type RepoProps = ComponentProps<typeof RepositoryCell>;
  type TitleProps = ComponentProps<typeof TitleAndLabels>;
  type TimesProps = ComponentProps<typeof AuthorAndTimes>;

  let {
    rowKey,
    item,
    logoUrl,
    fields,
    titleHover,
    ago,
    dated,
    pills,
    onOpenLinked,
    ...title
  }: Omit<TitleProps, "item"> & {
    /** What `data-issue-key` says, for the board to find the row by. */
    rowKey: string;
    item: RepoProps["item"] &
      TitleProps["item"] &
      TimesProps["item"] & { milestone?: { title: string } | null };
    logoUrl: RepoProps["logoUrl"];
    /** What the list leaves out of the row (#5857). */
    fields?: RowFields;
    ago: TimesProps["ago"];
    /** Which date the Activity cell shows. */
    dated?: TimesProps["dated"];
    /** The linked pull requests, one row per relation; an empty one is left out. */
    pills: PillRow<T>[];
    onOpenLinked: (linked: T, triggerId: string) => void;
  } = $props();
</script>

<!-- No whitespace between the nodes, which would be text in the row's cells.
     Prettier would add some between the cells, and an ignore comment covers
     one node, so a block that always draws makes them one. -->
<!-- prettier-ignore -->
{#if item}<div class="row issue-row" data-issue-key={rowKey}><RepositoryCell {item} {logoUrl} {titleHover} {fields} /><div
    class="title-cell"
  ><TitleAndLabels
      {...title}
      {item}
      {titleHover}
    />{#if item.milestone && (fields?.milestone ?? true)}<MilestoneChip
        title={item.milestone.title}
      />{/if}{#each pills as row (row.expandKey)}{#if row.items.length > 0}<ItemPills
          {row}
          onopen={onOpenLinked}
        />{/if}{/each}</div><div class="row-meta"><AuthorAndTimes
      {item}
      {fields}
      {ago}
      {dated}
      {titleHover}
    /><div class="empty-cell"></div></div><div class="go">→</div></div>{/if}
