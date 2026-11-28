// The one entry to the rows feature: the dashboard's pull request and issue
// rows (#5182). Rows become components part by part. Until a whole row is one,
// the board builds the row by hand and the finished parts are drawn into it.
import { type ComponentProps, flushSync, mount, unmount } from 'svelte';
import ItemPills from '#lib/ui/ItemPills.svelte';
import MergeState from '#lib/ui/MergeState.svelte';
import { type MergeFacts, mergeParts } from '#lib/ui/merge-state.js';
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
  // Svelte holds on to a mount's target until it is unmounted, so a row thrown
  // away with innerHTML or replaceWith would stay in memory.
  // A host can take more than one part: a Title cell has its start and its end.
  const drawn = new Map<HTMLElement, ReturnType<typeof mount>[]>();
  function keep(host: HTMLElement, part: ReturnType<typeof mount>) {
    const parts = drawn.get(host);
    if (parts) parts.push(part);
    else drawn.set(host, [part]);
  }
  function release(host: HTMLElement) {
    const parts = drawn.get(host);
    if (!parts) return;
    drawn.delete(host);
    for (const part of parts) void unmount(part);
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
      // A pill's badge goes in by attachment, which would otherwise run a
      // microtask later, after the board has measured its rows.
      flushSync();
    },
    /** Draws the merge state at the end of `host`; nothing when there is none. */
    drawMerge(host: HTMLElement, facts: MergeFacts) {
      const merge = mergeParts(facts);
      if (!merge) return;
      keep(host, mount(MergeState, { target: host, props: { merge } }));
    },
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
    prune() {
      for (const host of drawn.keys()) if (!host.isConnected) release(host);
    },
    destroy() {
      for (const host of drawn.keys()) release(host);
    },
  };
}
