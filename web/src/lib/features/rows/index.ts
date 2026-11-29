// The one entry to the rows feature: the dashboard's pull request and issue
// rows (#5182). Rows become components part by part. Until a whole row is one,
// the board builds the row by hand and the finished parts are drawn into it.
import { type ComponentProps, mount } from 'svelte';
import { listenCiPill } from '#lib/ui/ci-pill-tip.js';
import { createDrawnParts } from '#lib/ui/drawn-parts.js';
import ItemPills from '#lib/ui/ItemPills.svelte';
import type { PillRow } from '#lib/ui/pill-model.js';
import AuthorAndTimes from './AuthorAndTimes.svelte';
import ReleaseDetails from './ReleaseDetails.svelte';
import RepositoryCell from './RepositoryCell.svelte';
import ReviewPill from './ReviewPill.svelte';
import { commentCount } from './review-pill-tip.js';
import StackLines from './StackLines.svelte';
import TitleAndLabels from './TitleAndLabels.svelte';

type Props = ComponentProps<typeof AuthorAndTimes>;
type RepoProps = ComponentProps<typeof RepositoryCell>;
type TitleProps = ComponentProps<typeof TitleAndLabels>;
type ReleaseProps = ComponentProps<typeof ReleaseDetails>;
type StackProps = ComponentProps<typeof StackLines>;
type ReviewProps = ComponentProps<typeof ReviewPill>;

export function createRowCells(
  page: Pick<Props, 'ago' | 'titleHover'> & Pick<TitleProps, 'prefetch'>,
) {
  const { ago, titleHover, prefetch } = page;
  const parts = createDrawnParts();
  const { keep } = parts;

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
      // The badges listen in the turn they are drawn. Not by flushSync: that
      // runs every waiting update in the middle of the board's redraw, and an
      // error in any of them would stop the rows.
      const pills = host.lastElementChild as HTMLElement;
      for (const badge of pills.querySelectorAll<HTMLElement>('.ci-pill'))
        listenCiPill(badge);
    },
    drawMerge: parts.drawMerge,
    drawChips: parts.drawChips,
    drawCi: parts.drawCi,
    /** Draws the comment pill at the end of `host`; nothing at zero. */
    drawReview(host: HTMLElement, props: ReviewProps) {
      if (commentCount(props.item) <= 0) return;
      keep(host, mount(ReviewPill, { target: host, props }));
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
