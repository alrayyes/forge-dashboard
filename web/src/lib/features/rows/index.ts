// The one entry to the rows feature: the dashboard's pull request and issue
// rows (#5182). Each row is one component, element included, and so are a group's
// heading and a stack's list. The board still builds a pull request row's
// actions, wait chip, queue button and the status block's fix button by hand,
// and hands them over to be put into the row as it is drawn.
import { type ComponentProps, mount } from 'svelte';
import { listenCiPill } from '#lib/ui/ci-pill-tip.js';
import { createDrawnParts } from '#lib/ui/drawn-parts.js';
import type AuthorAndTimes from './AuthorAndTimes.svelte';
import GroupHeading from './GroupHeading.svelte';
import IssueRow from './IssueRow.svelte';
import type { StackRow } from './list-layout.js';
import PullRequestRow from './PullRequestRow.svelte';
import { type RowLayout, rowNotes } from './place-notes.js';
import StackGroup from './StackGroup.svelte';
import type TitleAndLabels from './TitleAndLabels.svelte';

export { default as ListPager } from './ListPager.svelte';
export {
  type ListEntry,
  listEntries,
  listGroups,
  pageHolding,
} from './list-layout.js';

type Props = ComponentProps<typeof AuthorAndTimes>;
type TitleProps = ComponentProps<typeof TitleAndLabels>;
type IssueProps<T> = ComponentProps<typeof IssueRow<T>>;
type PullProps<T> = ComponentProps<typeof PullRequestRow<T>>;
// What the rows feature hands every row itself.
type PageProps = 'ago' | 'titleHover' | 'prefetch';

/** What the board builds by hand for a pull request row. */
export interface BuiltNodes {
  /** The waiting chip, for its slot. */
  wait: HTMLElement | null;
  /** The row's controls, in order, for the action bar. */
  actions: HTMLElement[];
  /** The queue button, which ends the status cell. */
  queue: HTMLElement | null;
  /** The button that clears the status block's warning (#1943). */
  fix: HTMLElement | null;
}

export function createRowCells(
  page: Pick<Props, 'ago' | 'titleHover'> & Pick<TitleProps, 'prefetch'>,
) {
  const { ago, titleHover, prefetch } = page;
  const parts = createDrawnParts();
  const { keep } = parts;
  const notes = new WeakMap<HTMLElement, ReturnType<typeof rowNotes>>();

  // The badges listen in the turn they are drawn. Not by flushSync: that runs
  // every waiting update in the middle of the board's redraw, and an error in
  // any of them would stop the rows.
  function listenBadges(pills: Element) {
    // No onopen or wire here, as these are badges. If ItemPill ever passes
    // them to CiPill, the once-per-element guard would drop CiPill's own.
    for (const badge of pills.querySelectorAll<HTMLElement>('.ci-pill'))
      listenCiPill(badge);
  }

  return {
    /** Draws a group's heading, and its note if it has one, at the end of
     * `list`. */
    drawGroupHeading(
      list: HTMLElement,
      props: ComponentProps<typeof GroupHeading>,
    ) {
      const part = mount(GroupHeading, { target: list, props });
      // Let go of when the heading leaves the page.
      keep(list.querySelector(':scope > h3:last-of-type') as HTMLElement, part);
    },
    /** Draws a stack at the end of `list`, with the row `build` makes for each
     * member. A member the filters left out is dimmed, and says so. */
    drawStack<
      T extends ComponentProps<typeof StackGroup>['members'][number]['item'],
    >(
      list: HTMLElement,
      members: StackRow<T>[],
      build: (item: T) => HTMLElement,
    ) {
      const part = mount(StackGroup, { target: list, props: { members } });
      const stack = list.querySelector(
        ':scope > ul.stack-group:last-of-type',
      ) as HTMLElement;
      // Let go of when the stack leaves the page.
      keep(stack, part);
      members.forEach((member, i) => {
        const row = build(member.item);
        if (!member.matched) {
          // Kept so the stack stays whole, but not what was asked for.
          row.classList.add('stack-dim');
          const why = document.createElement('span');
          why.className = 'sr-only';
          why.textContent = "Doesn't match the filters.";
          row.querySelector('.title-cell')?.appendChild(why);
        }
        stack.children[i].appendChild(row);
      });
    },
    /** Draws a pull request row, its element included, at the end of `list`,
     * with what the board built, and puts its moving nodes where `layout`
     * wants them. Hands back the row and the two cells the board still reads. */
    drawPullRequestRow<T>(
      list: HTMLElement,
      props: Omit<PullProps<T>, PageProps | 'actions'>,
      built: BuiltNodes,
      layout: RowLayout,
    ) {
      // Drawn in a scratch element and the row moved out of it: see
      // drawIssueRow.
      const scratch = document.createElement('div');
      const part = mount(PullRequestRow<T>, {
        target: scratch,
        props: {
          ...props,
          actions: built.actions.length > 0,
          ago,
          titleHover,
          prefetch,
        },
      });
      const row = scratch.firstElementChild as HTMLElement;
      list.appendChild(row);
      keep(row, part);
      const at = (selector: string) =>
        row.querySelector<HTMLElement>(selector) as HTMLElement;
      const titleCell = at(':scope > .title-cell');
      const statusCell = at(':scope > .row-meta > .status-cell');
      // The row's own pill first, with what its click opens: it is set up once
      // per element, and the badges listen for less.
      listenCiPill(at('.ci-slot > .ci-pill'), props.ci.onopen, props.ci.wire);
      listenBadges(titleCell);
      // The slot takes room only while a chip is in it (#4590). It follows the
      // status in the markup, and on a phone and a narrow list that is the
      // order on screen (#3264). On a list wide enough for the one-line row the
      // status block moves under the title, so a fix button in it (Update
      // branch) takes Tab before the CI and comment pills. That matches the
      // screen, and tests/pr-row-centering.spec.ts pins it.
      if (built.wait) at('.wait-slot').appendChild(built.wait);
      // In a bar of its own: on a phone it is the card's last tier, after a
      // divider; on a wider screen the bar adds no box of its own.
      for (const action of built.actions)
        at('.row-action-bar').appendChild(action);
      if (built.queue) statusCell.appendChild(built.queue);
      if (built.fix) at('.status-area-fix').appendChild(built.fix);
      const place = rowNotes(row);
      notes.set(row, place);
      place(layout);
      return { row, titleCell, statusCell };
    },
    /** Moves a pull request row's nodes to where `layout` wants them; nothing
     * for any other row. */
    placeNotes(row: HTMLElement, layout: RowLayout) {
      notes.get(row)?.(layout);
    },
    /** Draws an issue row, its element included, at the end of `list`, and
     * hands the element back. */
    drawIssueRow<T>(
      list: HTMLElement,
      props: Omit<IssueProps<T>, PageProps>,
    ): HTMLElement {
      // Drawn in a scratch element and the row moved out of it, so the part's
      // anchor nodes never sit around the row in the list. A row moved between
      // two rows (the board replaces one that way) would otherwise be inside
      // the old part's range, and go with it when that is let go of.
      const scratch = document.createElement('div');
      const part = mount(IssueRow<T>, {
        target: scratch,
        props: { ...props, ago, titleHover, prefetch },
      });
      const row = scratch.firstElementChild as HTMLElement;
      list.appendChild(row);
      // Let go of when the row leaves the page.
      keep(row, part);
      listenBadges(row);
      return row;
    },
    /** Call once rows have been taken off the page. */
    prune: parts.prune,
    destroy: parts.destroy,
  };
}
