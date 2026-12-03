<script lang="ts" module>
  import type { ComponentProps } from "svelte";
  import GroupHeading from "./GroupHeading.svelte";
  import IssueRow from "./IssueRow.svelte";

  type RowProps<T> = ComponentProps<typeof IssueRow<T>>;

  /** One thing the list holds: a group's heading, or a row. */
  export type IssueLine<T> = { key: string } & (
    | { kind: "heading"; heading: ComponentProps<typeof GroupHeading> }
    | { kind: "row"; row: Omit<RowProps<T>, "titleHover" | "prefetch"> }
  );
</script>

<script lang="ts" generics="T">
  // The issue list: its headings and rows, in order, straight into the list's
  // element. Keyed, so a row that stays keeps its element and the focus in it.
  let {
    lines,
    titleHover,
    prefetch,
  }: {
    lines: IssueLine<T>[];
    titleHover: RowProps<T>["titleHover"];
    prefetch: RowProps<T>["prefetch"];
  } = $props();
</script>

{#each lines as line (line.key)}{#if line.kind === "heading"}<GroupHeading
      {...line.heading}
    />{:else}<IssueRow {...line.row} {titleHover} {prefetch} />{/if}{/each}
