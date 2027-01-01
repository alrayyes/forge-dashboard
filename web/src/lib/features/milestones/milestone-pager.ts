import {
  type Fetcher,
  type Merged,
  type MilestoneIssue,
  type MilestoneIssuesReply,
  type MilestoneState,
  type MilestoneTarget,
  mergeReplies,
  readMilestonePage,
} from '../../milestone-issues.js';

// Reads a milestone's issues one page at a time: the Open group first, then
// the Closed group, each with its own cursor, one call per repository. A
// cursor is only valid with the state it came from, so each is kept with it.

export type PagerView = Merged & {
  /** More issues wait, in either group. */
  hasMore: boolean;
  /** More open ones do, so a count of the loaded ones is a lower bound. */
  openHasMore: boolean;
};

export type PagerResult =
  | { kind: 'ready'; view: PagerView }
  | { kind: 'signed-out' }
  | { kind: 'missing' }
  | { kind: 'error'; message: string };

type Sizes = { first: number; more: number };

// undefined: not read yet. null: read to the end.
type Cursor = string | null | undefined;

export function createMilestonePager(
  doFetch: Fetcher,
  targets: MilestoneTarget[],
  sizes: Sizes,
) {
  let open: Cursor[] = [];
  let closed: Cursor[] = [];
  let latest: MilestoneIssuesReply[] = [];
  let items: MilestoneIssue[] = [];
  let pullRequests: MilestoneIssuesReply['pullRequests'] = {};

  function reset() {
    open = targets.map(() => undefined);
    closed = targets.map(() => undefined);
    latest = [];
    items = [];
    pullRequests = {};
  }

  // What repository `i` reads next, or nothing once both groups are done.
  function next(i: number): { state: MilestoneState; cursor?: string } | null {
    if (open[i] !== null)
      return { state: 'open', cursor: open[i] ?? undefined };
    if (closed[i] !== null)
      return { state: 'closed', cursor: closed[i] ?? undefined };
    return null;
  }

  const hasMore = () => targets.some((_, i) => next(i) !== null);

  const view = (): PagerView => ({
    ...mergeReplies(latest),
    items,
    pullRequests,
    hasMore: hasMore(),
    openHasMore: open.some((cursor) => cursor !== null),
  });

  // One read for every repository that has more, `limit` issues each.
  async function step(
    limit: number,
    cached: boolean,
  ): Promise<PagerResult | { kind: 'added'; count: number }> {
    const asks = targets.flatMap((target, i) => {
      const ask = next(i);
      return ask ? [{ target, i, ask }] : [];
    });
    const reads = await Promise.all(
      asks.map((a) =>
        readMilestonePage(doFetch, a.target, {
          ...a.ask,
          limit: Math.min(50, Math.max(1, limit)),
          cached,
        }),
      ),
    );
    for (const read of reads) if (read.kind !== 'ready') return read;
    let count = 0;
    reads.forEach((read, n) => {
      if (read.kind !== 'ready') return;
      const { i, ask } = asks[n];
      const reply = read.reply;
      (ask.state === 'open' ? open : closed)[i] = reply.nextCursor ?? null;
      // The board's open issues alone: nothing follows until the live read.
      if (!reply.complete) open[i] = closed[i] = null;
      latest[i] = reply;
      items = [...items, ...reply.items];
      pullRequests = { ...pullRequests, ...reply.pullRequests };
      count += reply.items.length;
    });
    return { kind: 'added', count };
  }

  // Reads until `size` more issues are in, or nothing is left. A short Open
  // group is filled from the Closed one.
  async function fill(size: number, cached: boolean): Promise<PagerResult> {
    let added = 0;
    while (added < size && hasMore()) {
      const result = await step(size - added, cached);
      if (result.kind !== 'added') return result;
      added += result.count;
    }
    return { kind: 'ready', view: view() };
  }

  return {
    /** Starts over: the first page. `cached` reads what the server kept. */
    async first(options: { cached?: boolean } = {}): Promise<PagerResult> {
      reset();
      const result = await fill(sizes.first, options.cached ?? false);
      // A failed read leaves nothing half-read behind it.
      if (result.kind !== 'ready') reset();
      return result;
    },
    /** The next page, in the group the last one ended in. */
    async more(): Promise<PagerResult> {
      const was = {
        open: [...open],
        closed: [...closed],
        items,
        pullRequests,
      };
      const result = await fill(sizes.more, false);
      if (result.kind !== 'ready') {
        open = was.open;
        closed = was.closed;
        items = was.items;
        pullRequests = was.pullRequests;
      }
      return result;
    },
  };
}
