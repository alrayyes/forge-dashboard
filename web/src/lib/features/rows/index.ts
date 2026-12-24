// The one entry to the rows feature: the dashboard's pull request and issue
// rows (#5182). Each row is one component, element included, and so are a group's
// heading and a stack's list, and each list is one keyed list. The board still
// builds a pull request row's wait chip, and its actions and status block fix
// button other than Merge, Close, the Renovate and Dependabot controls and
// Update branch, and Close's confirm step, by hand, and hands them over to be
// put into the row.
import type { ComponentProps } from 'svelte';
import { listenCiPill } from '#lib/ui/ci-pill-listen.js';
import type AuthorAndTimes from './AuthorAndTimes.svelte';
import type { Dated } from './activity.js';
import { createIssueList } from './issue-list.svelte.js';
import type { RowLayout } from './place-notes.js';
import { createPullRows } from './pull-list.svelte.js';
import type TitleAndLabels from './TitleAndLabels.svelte';

export type {
  AutoMergeOffer,
  CloseOffer,
  DependabotOffer,
  MergeOffer,
  RenovateOffer,
  UpdateBranchOffer,
} from '#lib/offers.js';
export { default as AuthorAndTimes } from './AuthorAndTimes.svelte';
export { default as AutoMergeButton } from './AutoMergeButton.svelte';
export { authorParts, type Dated, datedBy } from './activity.js';
export { boardHoldsPage } from './board-holds-page.js';
export { createDialogHeader } from './dialog-header.js';
export { dueChip } from './due-date.js';
export { createFooterButtons } from './footer-buttons.js';
export type { IssuePart } from './issue-list.svelte.js';
export { default as ListPager } from './ListPager.svelte';
export { createLiveRows } from './live-rows.js';
export type {
  DrawnRow,
  PullPart,
} from './pull-list.svelte.js';
export type { QueueOffer } from './QueueButton.svelte';
export { createRenderBoth } from './render-both.js';
export { whenWritten } from './review-pill-tip.js';
export { createRowChips } from './row-chips.js';
export {
  ALL_FIELDS,
  type RowFields,
  rowFields,
} from './row-fields.js';
export { holderNote } from './row-values.js';
export { createRowWaits } from './row-waits.js';
export { wireRowParts } from './wire-row-parts.js';

type Props = ComponentProps<typeof AuthorAndTimes>;
type TitleProps = ComponentProps<typeof TitleAndLabels>;

export function createRowCells(
  page: Pick<Props, 'ago' | 'titleHover'> &
    Pick<TitleProps, 'prefetch'> & {
      /** Which date the Activity cells show, asked at each draw: the list's
       * sort. Last activity where it is not given. */
      dated?: () => Dated;
    },
) {
  const { ago, titleHover, prefetch, dated } = page;
  const pulls = createPullRows();
  const lists: { destroy(): void }[] = [];

  // The badges listen in the turn they are drawn, not from an effect, which
  // the first draw of a list leaves waiting.
  function listenBadges(within: Element) {
    // No onopen or wire here, as these are badges. If ItemPill ever passes
    // them to CiPill, the once-per-element guard would drop CiPill's own.
    for (const badge of within.querySelectorAll<HTMLElement>('.ci-pill'))
      listenCiPill(badge);
  }

  const kept = <L extends { destroy(): void }>(list: L) => {
    lists.push(list);
    return list;
  };

  return {
    /** The pull request list in `list`: one keyed list of headings, rows and
     * stacks, kept until `destroy`. */
    pullList<T>(list: HTMLElement) {
      const drawn = kept(
        pulls.list<T>(list, { ago, dated, titleHover, prefetch }, listenBadges),
      );
      return {
        draw(...args: Parameters<typeof drawn.draw>) {
          drawn.draw(...args);
          titleHover.prune();
        },
        destroy: drawn.destroy,
      };
    },
    /** Moves a pull request row's nodes to where `layout` wants them; nothing
     * for any other row. */
    placeNotes(row: HTMLElement, layout: RowLayout) {
      pulls.placeNotes(row, layout);
    },
    /** The issue list in `list`: one keyed list of headings and rows, kept
     * until `destroy`. */
    issueList<T>(list: HTMLElement) {
      return kept(
        createIssueList<T>(
          list,
          { ago, dated, titleHover, prefetch },
          (drawn) => {
            listenBadges(drawn);
            titleHover.prune();
          },
        ),
      );
    },
    destroy() {
      for (const list of lists.splice(0)) list.destroy();
    },
  };
}
export { createAroundDraw } from './around-draw.js';
export { createBoardFactory } from './board.js';
export { createBoardDraw } from './board-draw.js';
export { createBoardRedraw } from './board-redraw.js';
export { createBoardShown } from './board-shown.js';
export { wireHoldRelease } from './hold-release.js';
export { createKeepPlace } from './keep-place.js';
export { createPauseToggle } from './pause-toggle.js';
export { createRevealRow } from './reveal-row.js';
export {
  dedupeRetryButtons,
  focusWaitChip,
  oneLineList,
} from './row-dom.js';
export {
  CI_LABELS,
  CI_SLOT_GLYPHS,
  earlierWhyId,
  mergePhaseReaders,
  onePage,
  relativeTime,
  SEGMENTED_CI,
  snapshotWaitsOnCi,
  unconfirmedConflict,
} from './row-values.js';
