// The one entry to the rows feature: the dashboard's pull request and issue
// rows (#5182). Each row's contents are one component. The board still builds
// a pull request row's actions, chips, status block and stack block by hand,
// puts them into the drawn row, and has the rows feature draw what is in them.
import { type ComponentProps, mount } from 'svelte';
import { listenCiPill } from '#lib/ui/ci-pill-tip.js';
import { createDrawnParts } from '#lib/ui/drawn-parts.js';
import type AuthorAndTimes from './AuthorAndTimes.svelte';
import IssueRow from './IssueRow.svelte';
import PullRequestRow from './PullRequestRow.svelte';
import StackLines from './StackLines.svelte';
import type TitleAndLabels from './TitleAndLabels.svelte';

type Props = ComponentProps<typeof AuthorAndTimes>;
type TitleProps = ComponentProps<typeof TitleAndLabels>;
type StackProps = ComponentProps<typeof StackLines>;
type IssueProps<T> = ComponentProps<typeof IssueRow<T>>;
type PullProps<T> = ComponentProps<typeof PullRequestRow<T>>;
// What the rows feature hands every row itself.
type PageProps = 'ago' | 'titleHover' | 'prefetch';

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

  return {
    /** Draws the whole of a pull request row into `row`, and hands back the
     * cells and slots for what the board still builds. The bar is null when
     * there is no action for it. */
    drawPullRequestRow<T>(
      row: HTMLElement,
      props: Omit<PullProps<T>, PageProps>,
    ) {
      keep(
        row,
        mount(PullRequestRow<T>, {
          target: row,
          props: { ...props, ago, titleHover, prefetch },
        }),
      );
      const part = (selector: string) =>
        row.querySelector<HTMLElement>(`:scope > ${selector}`);
      const titleCell = part('.title-cell') as HTMLElement;
      const statusCell = part('.row-meta > .status-cell') as HTMLElement;
      const slot = (selector: string) =>
        statusCell.querySelector<HTMLElement>(`:scope > ${selector}`);
      const ciSlot = slot('.state-group > .ci-slot') as HTMLElement;
      // The row's own pill first, with what its click opens: it is set up once
      // per element, and the badges listen for less.
      listenCiPill(
        ciSlot.firstElementChild as HTMLElement,
        props.ci.onopen,
        props.ci.wire,
      );
      listenBadges(titleCell);
      return {
        titleCell,
        statusCell,
        ciSlot,
        waitSlot: slot('.wait-slot') as HTMLElement,
        bar: slot('.row-action-bar'),
      };
    },
    /** Draws the whole of an issue row into `row`. */
    drawIssueRow<T>(row: HTMLElement, props: Omit<IssueProps<T>, PageProps>) {
      keep(
        row,
        mount(IssueRow<T>, {
          target: row,
          props: { ...props, ago, titleHover, prefetch },
        }),
      );
      listenBadges(row);
    },
    drawChips: parts.drawChips,
    drawStatusBlock: parts.drawStatusBlock,
    /** Draws a stacked row's lines into `host`, which the board may move. */
    drawStack(host: HTMLElement, props: StackProps) {
      keep(host, mount(StackLines, { target: host, props }));
    },
    /** Call once rows have been taken off the page. */
    prune: parts.prune,
    destroy: parts.destroy,
  };
}
