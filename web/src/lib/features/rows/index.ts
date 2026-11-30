// The one entry to the rows feature: the dashboard's pull request and issue
// rows (#5182). An issue row is one component. A pull request row becomes one
// part by part: until it is whole, the board builds it by hand and the finished
// parts are drawn into it.
import { type ComponentProps, mount } from 'svelte';
import { listenCiPill } from '#lib/ui/ci-pill-tip.js';
import { createDrawnParts } from '#lib/ui/drawn-parts.js';
import ItemPills from '#lib/ui/ItemPills.svelte';
import { type MergeFacts, mergeParts } from '#lib/ui/merge-state.js';
import type { PillRow } from '#lib/ui/pill-model.js';
import AuthorAndTimes from './AuthorAndTimes.svelte';
import IssueRow from './IssueRow.svelte';
import ReleaseDetails from './ReleaseDetails.svelte';
import RepositoryCell from './RepositoryCell.svelte';
import ReviewPill from './ReviewPill.svelte';
import { commentCount } from './review-pill-tip.js';
import StackLines from './StackLines.svelte';
import StatusCell from './StatusCell.svelte';
import TitleAndLabels from './TitleAndLabels.svelte';

type Props = ComponentProps<typeof AuthorAndTimes>;
type RepoProps = ComponentProps<typeof RepositoryCell>;
type TitleProps = ComponentProps<typeof TitleAndLabels>;
type ReleaseProps = ComponentProps<typeof ReleaseDetails>;
type StackProps = ComponentProps<typeof StackLines>;
type IssueProps<T> = ComponentProps<typeof IssueRow<T>>;
type ReviewProps = ComponentProps<typeof ReviewPill>;
// Whether the flags slot is drawn follows from what goes into it.
type StatusProps = Omit<ComponentProps<typeof StatusCell>, 'flags'> & {
  merge: MergeFacts;
  review: ReviewProps;
};

export function createRowCells(
  page: Pick<Props, 'ago' | 'titleHover'> & Pick<TitleProps, 'prefetch'>,
) {
  const { ago, titleHover, prefetch } = page;
  const parts = createDrawnParts();
  const { keep } = parts;

  // The badges listen in the turn they are drawn. Not by flushSync: that runs
  // every waiting update in the middle of the board's redraw, and an error in
  // any of them would stop the rows.
  function listenBadges(pills: Element) {
    // No onopen or wire here, as these are badges. If ItemPill ever passes
    // them to CiPill, the once-per-element guard would drop CiPill's own.
    for (const badge of pills.querySelectorAll<HTMLElement>('.ci-pill'))
      listenCiPill(badge);
  }

  /** Draws the comment pill at the end of `host`; nothing at zero. */
  function drawReview(host: HTMLElement, props: ReviewProps) {
    if (commentCount(props.item) <= 0) return;
    keep(host, mount(ReviewPill, { target: host, props }));
  }

  return {
    /** Draws the author, Created and Updated cells at the end of `host`. */
    draw(host: HTMLElement, item: Props['item']) {
      keep(
        host,
        mount(AuthorAndTimes, {
          target: host,
          props: { ago, titleHover, item },
        }),
      );
    },
    /** Draws the Repository cell at the end of `host`. */
    drawRepo(
      host: HTMLElement,
      item: RepoProps['item'],
      logoUrl: RepoProps['logoUrl'],
    ) {
      keep(
        host,
        mount(RepositoryCell, {
          target: host,
          props: { titleHover, item, logoUrl },
        }),
      );
    },
    /** Draws the open button and label chips at the end of `host`. */
    drawTitle(
      host: HTMLElement,
      props: Omit<TitleProps, 'titleHover' | 'prefetch'>,
    ) {
      keep(
        host,
        mount(TitleAndLabels, {
          target: host,
          props: { ...props, titleHover, prefetch },
        }),
      );
    },
    /** Draws a row's pills at the end of `host`; nothing when there are none. */
    drawPills<T>(
      host: HTMLElement,
      row: PillRow<T>,
      onopen: (item: T, triggerId: string) => void,
    ) {
      if (row.items.length === 0) return;
      keep(host, mount(ItemPills<T>, { target: host, props: { row, onopen } }));
      listenBadges(host.lastElementChild as HTMLElement);
    },
    /** Draws the whole of an issue row into `row`. */
    drawIssueRow<T>(
      row: HTMLElement,
      props: Omit<IssueProps<T>, 'ago' | 'titleHover' | 'prefetch'>,
    ) {
      keep(
        row,
        mount(IssueRow<T>, {
          target: row,
          props: { ...props, ago, titleHover, prefetch },
        }),
      );
      listenBadges(row);
    },
    drawMerge: parts.drawMerge,
    drawChips: parts.drawChips,
    drawCi: parts.drawCi,
    drawStatusBlock: parts.drawStatusBlock,
    drawReview,
    /**
     * Draws the status cell at the end of `host`, with the merge state and the
     * comment pill, and hands back the cell and the slots for what the board
     * still builds. The bar is null when there is no action for it.
     */
    drawStatus(host: HTMLElement, { merge, review, ...props }: StatusProps) {
      const flags = !!mergeParts(merge) || commentCount(review.item) > 0;
      keep(
        host,
        mount(StatusCell, { target: host, props: { ...props, flags } }),
      );
      const cell = host.lastElementChild as HTMLElement;
      const slot = (selector: string) =>
        cell.querySelector<HTMLElement>(`:scope > ${selector}`);
      const flagsSlot = slot('.status-flags');
      if (flagsSlot) {
        parts.drawMerge(flagsSlot, merge);
        drawReview(flagsSlot, review);
      }
      return {
        cell,
        ciSlot: slot('.state-group > .ci-slot') as HTMLElement,
        waitSlot: slot('.wait-slot') as HTMLElement,
        bar: slot('.row-action-bar'),
      };
    },
    /** Draws a stacked row's lines into `host`, which the board may move. */
    drawStack(host: HTMLElement, props: StackProps) {
      keep(host, mount(StackLines, { target: host, props }));
    },
    /** Draws the release version and behind note at the end of `host`. */
    drawRelease(host: HTMLElement, item: ReleaseProps['item']) {
      keep(host, mount(ReleaseDetails, { target: host, props: { item } }));
    },
    /** Call once rows have been taken off the page. */
    prune: parts.prune,
    destroy: parts.destroy,
  };
}
