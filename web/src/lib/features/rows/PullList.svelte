<script lang="ts" module>
  import type { ComponentProps } from "svelte";
  import GroupHeading from "./GroupHeading.svelte";
  import PullRequestRow from "./PullRequestRow.svelte";
  import SameTitleGroup from "./SameTitleGroup.svelte";
  import StackGroup from "./StackGroup.svelte";

  export type PullRowProps<T> = ComponentProps<typeof PullRequestRow<T>>;
  type ListProps = "titleHover" | "prefetch";

  /** A row's props, but for what the whole list is given once. */
  export type PullRowLine<T> = Omit<PullRowProps<T>, ListProps>;

  /** One thing the list holds: a group's heading, a row, a stack, or a group
   * of one update in several repositories. */
  export type PullLine<T> = { key: string } & (
    | { kind: "heading"; heading: ComponentProps<typeof GroupHeading> }
    | { kind: "row"; row: PullRowLine<T> }
    | {
        kind: "stack";
        members: {
          item: PullRowProps<T>["item"];
          matched: boolean;
          row: PullRowLine<T>;
        }[];
      }
    | {
        kind: "same-title";
        members: { item: PullRowProps<T>["item"]; row: PullRowLine<T> }[];
      }
  );
</script>

<script lang="ts" generics="T">
  // The pull request list: its headings, rows and stacks, in order, straight
  // into the list's element. Keyed, so a row that stays keeps its element and
  // the focus in it. A row that joins or leaves a stack is drawn anew.
  let {
    lines,
    titleHover,
    prefetch,
  }: {
    lines: PullLine<T>[];
    titleHover: PullRowProps<T>["titleHover"];
    prefetch: PullRowProps<T>["prefetch"];
  } = $props();
</script>

<!-- No whitespace between the nodes, which would be text in the list. -->
<!-- prettier-ignore -->
{#each lines as line (line.key)}{#if line.kind === "heading"}<GroupHeading
      {...line.heading}
    />{:else if line.kind === "row"}<PullRequestRow
      {...line.row}
      {titleHover}
      {prefetch}
    />{:else if line.kind === "same-title"}<SameTitleGroup members={line.members}
      >{#snippet row(member)}<PullRequestRow
          {...member.row}
          {titleHover}
          {prefetch}
        />{/snippet}</SameTitleGroup
    >{:else}<StackGroup members={line.members}
      >{#snippet row(member, step)}<PullRequestRow
          {...member.row}
          {step}
          {titleHover}
          {prefetch}
        />{/snippet}</StackGroup
    >{/if}{/each}
