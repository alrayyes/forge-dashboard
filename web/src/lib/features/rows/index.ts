// The one entry to the rows feature: the dashboard's pull request and issue
// rows (#5182). Rows become components part by part. Until a whole row is one,
// the board builds the row by hand and the finished parts are drawn into it.
import { type ComponentProps, mount, unmount } from 'svelte';
import AuthorAndTimes from './AuthorAndTimes.svelte';

type Props = ComponentProps<typeof AuthorAndTimes>;

export function createRowCells(page: Pick<Props, 'ago' | 'titleHover'>) {
  // Svelte holds on to a mount's target until it is unmounted, so a row thrown
  // away with innerHTML or replaceWith would stay in memory.
  const drawn = new Map<HTMLElement, ReturnType<typeof mount>>();
  function release(host: HTMLElement) {
    const cells = drawn.get(host);
    if (!cells) return;
    drawn.delete(host);
    void unmount(cells);
  }

  return {
    /** Draws the author, Created and Updated cells at the end of `host`. */
    draw(host: HTMLElement, item: Props['item']) {
      drawn.set(
        host,
        mount(AuthorAndTimes, { target: host, props: { ...page, item } }),
      );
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
