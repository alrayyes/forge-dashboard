<script lang="ts" generics="T">
  // An issue row: the row element, with the key live updates find it by, and
  // in it the repository, the title with its labels and linked pull requests,
  // the author and times, and the arrow. No text between the elements, as the
  // row's grid and flex cells expect.
  import type { ComponentProps } from "svelte";
  import { type Waiting, waitingDays } from "#lib/data/outside-contributor.js";
  import { domSafeId } from "#lib/data/pull-key.js";
  import type { Schema } from "#lib/data/api.js";
  import AttrChip from "#lib/ui/AttrChip.svelte";
  import { blockedByLabel } from "#lib/data/blocked-by.js";
  import ItemPill from "#lib/ui/ItemPill.svelte";
  import ItemPills from "#lib/ui/ItemPills.svelte";
  import ShippedPill from "#lib/ui/ShippedPill.svelte";
  import { type ShippedRelease, shippedModel } from "#lib/ui/shipped-in.js";
  import type { LinkPillModel, PillRow } from "#lib/ui/pill-model.js";
  import AuthorAndTimes from "./AuthorAndTimes.svelte";
  import { dueChip } from "#lib/ui/due-date.js";
  import MilestoneChip from "#lib/ui/MilestoneChip.svelte";
  import type { MilestoneCounts } from "#lib/ui/milestone-counts.js";
  import StateIcon from "#lib/ui/StateIcon.svelte";
  import SubIssuesChip from "./SubIssuesChip.svelte";
  import NeedsYouChip from "#lib/ui/NeedsYouChip.svelte";
  import { forgeNotices } from "#lib/forge-notices.svelte.js";
  import OutsideContributorChip from "#lib/OutsideContributorChip.svelte";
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
    onOpenRelated,
    onOpenSection,
    milestoneOpens,
    closed = false,
    closedBy,
    state,
    keyAttr = "data-issue-key",
    ...title
  }: Omit<TitleProps, "item"> & {
    /** What the key attribute says, for the board to find the row by. */
    rowKey: string;
    item: RepoProps["item"] &
      TitleProps["item"] &
      TimesProps["item"] &
      Waiting & {
        /** The issue's due date, a calendar date. */
        dueOn?: string;
        shippedIn?: readonly ShippedRelease[];
        subIssues?: { done: number; total: number };
        blockedBy?: Schema<"BlockedBy">;
        milestone?:
          ({ number: number; title: string } & MilestoneCounts) | null;
      };
    logoUrl: RepoProps["logoUrl"];
    /** What the list leaves out of the row (#5857). */
    fields?: RowFields;
    ago: TimesProps["ago"];
    /** Which date the Activity cell shows. */
    dated?: TimesProps["dated"];
    /** The linked pull requests, one row per relation; an empty one is left out. */
    pills: PillRow<T>[];
    onOpenLinked: (linked: T, triggerId: string) => void;
    /** Opens the row's pop-up at its Related band, from the "+N" button. */
    onOpenRelated?: (triggerId: string) => void;
    /** Opens the row's pop-up at its Sub-issues or Blocked by section, from
     * the chip of that name (#8047). Absent: the chips are plain text. */
    onOpenSection?: (
      section: "sub-issues" | "blocked-by",
      triggerId: string,
    ) => void;
    /** What the milestone dialog asks of the page: open an issue's or a pull
     * request's pop-up. Rows that draw no milestone chip leave it out. */
    milestoneOpens?: Pick<
      ComponentProps<typeof MilestoneChip>,
      "onOpenIssue" | "onOpenLinked"
    >;
    /** A closed issue (the milestone dialog): the title struck through and
     * dimmed. Its state is the row's icon. */
    closed?: boolean;
    /** The pull request that closed it, a link, with no pipeline. */
    closedBy?: LinkPillModel;
    /** The state icon at the row's start (the milestone dialog). */
    state?: "progress" | "open" | "closed";
    /** The attribute the key is written to. A second list on the page names
     * its own, so the board never finds a row that is not its own. */
    keyAttr?: string;
  } = $props();

  // A closed issue's due date no longer asks anything of anyone.
  const due = $derived(closed ? null : dueChip(item?.dueOn));
</script>

<!-- No whitespace between the nodes, which would be text in the row's cells.
     Prettier would add some between the cells, and an ignore comment covers
     one node, so a block that always draws makes them one. -->
<!-- prettier-ignore -->
{#if item}<div class={["row", "issue-row", closed && "is-closed"]} {...{ [keyAttr]: rowKey }}>{#if state}<span class="row-state" data-state={state}><StateIcon {state} /></span>{/if}{#if closed}<span class="sr-only closed-word">Closed</span>{/if}<RepositoryCell {item} {logoUrl} {titleHover} {fields} /><div
    class="title-cell"
  ><TitleAndLabels
      {...title}
      {item}
      {titleHover}
    />{#if !closed}<NeedsYouChip
        label={forgeNotices.markFor(item)}
      /><OutsideContributorChip {item} waiting={waitingDays(item)} />{/if}{#if due}<AttrChip
        name={due.overdue ? "due overdue" : "due"}
        label={due.label}
        icon="calendar"
      />{/if}{#if item.milestone && milestoneOpens && (fields?.milestone ?? true)}<MilestoneChip
        title={item.milestone.title}
        openCount={item.milestone.openCount}
        closedCount={item.milestone.closedCount}
        id="milestone-chip-{domSafeId(rowKey)}"
        targets={[
          {
            forge: item.forge,
            repo: item.repo,
            number: item.milestone.number,
          },
        ]}
        {...milestoneOpens}
        term={title.term}
      />{/if}{#if item.subIssues}<SubIssuesChip
        {...item.subIssues}
        id={onOpenSection && `sub-issues-chip-${domSafeId(rowKey)}`}
        onpress={onOpenSection &&
          (() =>
            onOpenSection("sub-issues", `sub-issues-chip-${domSafeId(rowKey)}`))}
      />{/if}{#if item.blockedBy}<AttrChip
        name="blocked-by"
        label={blockedByLabel(item.blockedBy, item.repo)}
        id={onOpenSection && `blocked-chip-${domSafeId(rowKey)}`}
        onpress={onOpenSection &&
          (() =>
            onOpenSection("blocked-by", `blocked-chip-${domSafeId(rowKey)}`))}
      />{/if}{#if closedBy}<ItemPill pill={closedBy} />{/if}<ItemPills
        rows={pills}
        onopen={onOpenLinked}
        onmore={onOpenRelated}
        moreName={(count) =>
          `${count} more linked pull ${count === 1 ? 'request' : 'requests'}, opens the related list`}
      /><ShippedPill model={shippedModel(item.shippedIn, { forge: item.forge, repo: item.repo })} idBase="shipped-{domSafeId(rowKey)}" /></div><div class="row-meta"><AuthorAndTimes
      {item}
      {fields}
      {ago}
      {dated}
      {titleHover}
    /><div class="empty-cell"></div></div><div class="go">→</div></div>{/if}

<style>
  /* A closed row's text is dimmed and its title struck through; the state
     icon at the row's start says it in shape. */
  :global(.row.is-closed .title-text),
  :global(.row.is-closed .author),
  :global(.row.is-closed .repo-name) {
    color: var(--ink-3);
  }
  :global(.row.is-closed .title-text) {
    text-decoration: line-through;
    text-decoration-color: var(--ink-3);
  }
  :global(.row.is-closed .title-text .num) {
    text-decoration: none;
    display: inline-block;
  }
</style>
