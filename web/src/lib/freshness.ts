// Whether updates still reach the page (#6135). The live control reads "Not
// updating" once the server has not answered for two read intervals, or the
// stream has been down for longer than one. It goes by when the page last
// heard from the server, not by the snapshot's own time: the server reads the
// forges far less often than a page reads the server.

export type Freshness = {
  // When the server last answered. Null before the first answer, and on a page
  // with no poll, where silence on the stream says nothing.
  heardAt: number | null;
  downSince: number | null;
  // The read interval as of the last answer.
  intervalSeconds?: number;
};

export const FRESH: Freshness = { heardAt: null, downSince: null };

// The server's steady read advice. Its shorter advice during a first refresh
// would call a held first read an outage.
const MIN_INTERVAL_SECONDS = 30;

export const heard = (
  f: Freshness,
  now: number,
  intervalSeconds?: number,
): Freshness => ({ ...f, heardAt: now, intervalSeconds });

// The first error starts the wait; the retries after it don't restart it.
export const streamDown = (f: Freshness, now: number): Freshness => ({
  ...f,
  downSince: f.downSince ?? now,
});

export const streamUp = (f: Freshness): Freshness => ({
  ...f,
  downSince: null,
});

export function isNotUpdating(
  { heardAt, downSince, intervalSeconds }: Freshness,
  now: number,
  // When the tab was last out of view. A hidden tab's timers run about once a
  // minute, so the quiet up to then says nothing.
  seenSince = 0,
): boolean {
  const interval = Math.max(intervalSeconds ?? 0, MIN_INTERVAL_SECONDS) * 1000;
  return (
    (heardAt !== null && now - Math.max(heardAt, seenSince) > 2 * interval) ||
    (downSince !== null && now - downSince > interval)
  );
}
