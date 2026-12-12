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

export type { AutoMergeOffer } from './AutoMergeButton.svelte';
export { type Dated, datedBy } from './activity.js';
export type { CloseOffer } from './CloseButton.svelte';
export type {
  DependabotCommand,
  DependabotOffer,
} from './DependabotButton.svelte';
export { createDialogHeader } from './dialog-header.js';
export { createFooterButtons } from './footer-buttons.js';
export type { IssuePart } from './issue-list.svelte.js';
export { default as ListPager } from './ListPager.svelte';
export {
  type ListEntry,
  listEntries,
  listGroups,
  pageHolding,
} from './list-layout.js';
export type { MergeOffer } from './MergeButton.svelte';
export type {
  DrawnRow,
  PullPart,
  PullRow,
} from './pull-list.svelte.js';
export type { QueueOffer } from './QueueButton.svelte';
export type { RenovateOffer } from './RenovateButton.svelte';
export {} from './retry-said.js';
export { whenWritten } from './review-pill-tip.js';
export { createRowChips } from './row-chips.js';
export { ALL_FIELDS, type RowFields, rowFields } from './row-fields.js';
export { createRowParts } from './row-parts.js';
export type { UpdateBranchOffer } from './UpdateBranchButton.svelte';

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
export { type BoardPage, createBoardFactory, type Drawn } from './board.js';
export { type BoardLists, createBoardDraw } from './board-draw.js';
export { createKeepPlace } from './keep-place.js';
export { createRevealRow, type RevealPage } from './reveal-row.js';
export {
  dedupeRetryButtons,
  focusWaitChip,
  isBuilt,
  isDependabot,
  isRenovate,
  lockedRenovate,
  oneLineList,
  unlessRetrySaid,
} from './row-dom.js';
export {
  armedSaysCiWait,
  autoMergeCiWaitIsStale,
  autoUpdateChip,
  CI_LABELS,
  CI_SLOT_GLYPHS,
  ciWaitIsStale,
  conflictShown,
  conflictWarnsAlone,
  earlierWhyId,
  holderNote,
  liveUpdateBranch,
  mergePhaseIsBusy,
  mergePhaseIsSettled,
  mergeWaitKind,
  onePage,
  rebaseBesideMergeWanted,
  relativeTime,
  rowPrimaryAction,
  SEGMENTED_CI,
  snapshotWaitsOnCi,
  stoppedCiReason,
  unconfirmedConflict,
  updateBranchBesidePrimary,
} from './row-values.js';
