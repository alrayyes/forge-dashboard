<script lang="ts" generics="T">
  // A pull request row: its element, with the key the live updates find it
  // by, and the repository, the title with its labels, closing and referenced
  // issues and release details, the author, times and status cell and the
  // arrow. Some of these nodes move with the width of the list
  // (place-notes.ts). No text between the elements, as the row's grid and
  // flex cells expect.
  import type { ComponentProps } from "svelte";
  import { type Waiting, waitingDays } from "#lib/data/outside-contributor.js";
  import { domSafeId } from "#lib/data/pull-key.js";
  import ItemPills from "#lib/ui/ItemPills.svelte";
  import ShippedPill from "#lib/ui/ShippedPill.svelte";
  import { type ShippedRelease, shippedModel } from "#lib/ui/shipped-in.js";
  import type { PillRow } from "#lib/ui/pill-model.js";
  import AuthorAndTimes from "./AuthorAndTimes.svelte";
  import ReleaseDetails from "./ReleaseDetails.svelte";
  import ReviewPill from "./ReviewPill.svelte";
  import { commentCount } from "#lib/ui/review-pill-tip.js";
  import MilestoneChip from "#lib/ui/MilestoneChip.svelte";
  import type { MilestoneCounts } from "#lib/ui/milestone-counts.js";
  import NeedsYouChip from "#lib/ui/NeedsYouChip.svelte";
  import { forgeNotices } from "#lib/forge-notices.svelte.js";
  import OutsideContributorChip from "#lib/OutsideContributorChip.svelte";
  import RepositoryCell from "./RepositoryCell.svelte";
  import type { RowFields } from "./row-fields.js";
  import StateRail from "#lib/ui/StateRail.svelte";
  import StatusCell from "./StatusCell.svelte";
  import TitleAndLabels from "./TitleAndLabels.svelte";

  type RepoProps = ComponentProps<typeof RepositoryCell>;
  type TitleProps = ComponentProps<typeof TitleAndLabels>;
  type TimesProps = ComponentProps<typeof AuthorAndTimes>;
  type ReleaseProps = ComponentProps<typeof ReleaseDetails>;
  type StatusProps = ComponentProps<typeof StatusCell>;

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
    milestoneOpens,
    release,
    armed,
    actions,
    autoMerge,
    autoUpdate,
    mergeAction,
    chips,
    status,
    step,
    waitsOn,
    closeLock,
    queue,
    close,
    renovate,
    renovateFix,
    dependabot,
    dependabotFix,
    update,
    resolve,
    open,
    ci,
    merge,
    review,
    runnerWait,
    term = "",
    closed = false,
    ...title
  }: Omit<TitleProps, "item"> &
    Omit<StatusProps, "item"> & {
      /** The key the board finds the row by, in `data-pr-key`. */
      rowKey: string;
      item: RepoProps["item"] &
        TitleProps["item"] &
        TimesProps["item"] &
        ReleaseProps["item"] &
        StatusProps["item"] &
        ComponentProps<typeof ReviewPill>["item"] &
        Waiting & {
          shippedIn?: readonly ShippedRelease[];
          milestone?:
            ({ number: number; title: string } & MilestoneCounts) | null;
        };
      /** What the milestone dialog asks of the page. A row without it draws
       * no milestone chip. */
      milestoneOpens?: Pick<
        ComponentProps<typeof MilestoneChip>,
        "onOpenIssue" | "onOpenLinked"
      >;
      logoUrl: RepoProps["logoUrl"];
      /** The title cell's comment count; none is drawn without a comment. */
      review: ComponentProps<typeof ReviewPill>;
      /** What the list leaves out of the row (#5857). */
      fields?: RowFields;
      ago: TimesProps["ago"];
      /** Which date the Activity cell shows. */
      dated?: TimesProps["dated"];
      /** The linked issues, one row per relation; an empty one is left out. */
      pills: PillRow<T>[];
      onOpenLinked: (linked: T, triggerId: string) => void;
      /** Opens the row's pop-up at its Related band, from the "+N" button. */
      onOpenRelated?: (triggerId: string) => void;
      /** Merged or closed: nothing on it waits on anyone. */
      closed?: boolean;
      /** The Releases page's version and behind note end the title cell. */
      release: boolean;
      /** Which step of its stack the row is; unset outside one. */
      step?: RepoProps["step"];
      /** Why a step of a stack can't merge yet, for a screen reader only. */
      waitsOn?: string;
      /** Why the queued checks don't start: no runner is online (#8058). */
      runnerWait?: string;
    } = $props();
</script>

<!-- No whitespace between the nodes, which would be text in the row's cells.
     Prettier would add some between the cells, and an ignore comment covers
     one node, so a block that always draws makes them one. -->
<!-- prettier-ignore -->
{#if item}<div class="row" data-pr-key={rowKey}><RepositoryCell {item} {logoUrl} {titleHover} {fields} {step} /><div
    class="title-cell"
  ><TitleAndLabels
      {...title}
      {item}
      {titleHover}
      {term}
    />{#if !closed}<NeedsYouChip label={forgeNotices.markFor(item)} />{/if}<OutsideContributorChip {item} waiting={waitingDays(item)} />{#if item.milestone && milestoneOpens && (fields?.milestone ?? true)}<MilestoneChip
        title={item.milestone.title}
        {term}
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
      />{/if}<ItemPills
        rows={pills}
        onopen={onOpenLinked}
        onmore={onOpenRelated}
        moreName={(count) =>
          `${count} more linked ${count === 1 ? 'issue' : 'issues'}, opens the related list`}
      /><ShippedPill model={shippedModel(item.shippedIn, { forge: item.forge, repo: item.repo })} idBase="shipped-{domSafeId(rowKey)}" />{#if commentCount(review.item) > 0}<ReviewPill {...review} />{/if}{#if release}<ReleaseDetails {item} />{/if}{#if runnerWait}<p class="runner-wait">{runnerWait}</p>{/if}{#if waitsOn}<span class="sr-only">{waitsOn}</span>{/if}</div><div
    class="row-meta"
  ><AuthorAndTimes
      {item}
      {fields}
      {ago}
      {dated}
      {titleHover}
    /><StatusCell
      {item}
      {armed}
      {actions}
      {autoMerge}
      {autoUpdate}
      {mergeAction}
      {chips}
      {status}
      {closeLock}
      {queue}
      {close}
      {renovate}
      {renovateFix}
      {dependabot}
      {dependabotFix}
      {update}
      {resolve}
      {open}
      {ci}
      {merge}
    /></div><div class="go">→</div><StateRail
    /></div>{/if}

<style>
  /* A line of its own under the title and its chips. */
  .runner-wait {
    flex-basis: 100%;
    margin: 0;
    font-size: 0.78125rem;
    color: var(--ink-2);
    overflow-wrap: anywhere;
  }
</style>
