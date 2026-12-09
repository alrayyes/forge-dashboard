// The Main branches page follows the dashboard stream like the other pages:
// each message carries the page's rows as `mainBranches`, and the page keeps
// no poll of its own (#2884). GET /api/v1/main-branches is the one fallback read,
// asked for when the stream is down and again when it comes back, since the
// server sends nothing on connect and a change in the gap would stay unseen.

import { checkFeed, type FeedSource } from './check-feed';
import type { Retyped } from './data/api.js';
import type { MainBranches } from './main-branches';

// The part of an EventSource this needs, so a test can stand in for it.
export type StreamSource = {
  onopen: (() => void) | null;
  onmessage: ((event: { data: string }) => void) | null;
  onerror: (() => void) | null;
  readyState: number;
  close(): void;
};

const CLOSED = 2;
const RETRY_MIN_MS = 2000;
const RETRY_MAX_MS = 30000;
// A stream that has not opened by then sits behind something that buffers it.
const CONNECT_MS = 30000;
// Streams in a row that never opened, after which the page stops making the
// fallback read. It keeps reopening: with no poll, nothing else would bring
// the page back (#6135).
const FAILURE_LIMIT = 5;

type Follow = {
  open?: () => StreamSource;
  onPage: (page: MainBranches) => void;
  // The stream closed: read the page once, as the fallback.
  onDown: () => void;
  // The stream opened again after being down: read the page once, for what
  // changed in the gap.
  onUp: () => void;
  // The stream errored or did not open (true), or opened (false) (#6135).
  onStream?: (down: boolean) => void;
  schedule?: (fn: () => void, ms: number) => () => void;
  // A hidden tab is shown again (#6434): the stream may have been throttled or
  // frozen meanwhile, so the page is read once, as after a gap. Returns how to
  // stop listening.
  onShown?: (fn: () => void) => () => void;
};

function openDashboardStream(): StreamSource {
  // An EventSource passes its handlers an event; these take none they use.
  const source = new EventSource(
    checkFeed.streamUrl('/api/v1/dashboard/stream'),
  );
  // The job lists of an open pipeline dialog ride this stream too.
  checkFeed.attach(source as unknown as FeedSource);
  return source as unknown as StreamSource;
}

function onTabShown(fn: () => void): () => void {
  if (typeof document === 'undefined') return () => {};
  const shown = () => {
    if (!document.hidden) fn();
  };
  document.addEventListener('visibilitychange', shown);
  return () => document.removeEventListener('visibilitychange', shown);
}

function scheduleTimeout(fn: () => void, ms: number): () => void {
  const timer = setTimeout(fn, ms);
  return () => clearTimeout(timer);
}

// Opens the stream and hands each page to onPage. A stream that closed (the
// server answers 404 until it runs a refresh for the user, and EventSource
// never retries a non-200) is opened again after a wait that doubles, from 2s,
// up to 30s, and starts over once a connection opens. Returns the cleanup.
export function followMainBranchPage({
  open = openDashboardStream,
  onPage,
  onDown,
  onUp,
  onStream,
  schedule = scheduleTimeout,
  onShown = onTabShown,
}: Follow): () => void {
  let source: StreamSource | null = null;
  let cancelRetry: (() => void) | null = null;
  let retryMs = RETRY_MIN_MS;
  let stopped = false;
  let failures = 0;
  let wasDown = false;

  function connect() {
    cancelRetry = null;
    if (stopped) return;
    const next = open();
    source = next;
    const cancelWatchdog = schedule(() => {
      if (next !== source) return;
      next.close();
      fail(next);
    }, CONNECT_MS);
    next.onopen = () => {
      cancelWatchdog();
      onStream?.(false);
      retryMs = RETRY_MIN_MS;
      failures = 0;
      if (wasDown) onUp();
      wasDown = false;
    };
    next.onmessage = (event) => {
      try {
        const message: Retyped<
          'Dashboard',
          { mainBranches?: MainBranches }
        > | null = JSON.parse(event.data);
        if (message?.mainBranches) onPage(message.mainBranches);
      } catch {
        // A malformed event is not worth surfacing; the next one replaces it.
      }
    };
    next.onerror = () => {
      // Not closed means the browser is retrying on its own. It reopens the
      // same stream, so the gap still needs a catch-up read on open.
      if (next.readyState !== CLOSED) {
        onStream?.(true);
        wasDown = true;
        return;
      }
      cancelWatchdog();
      fail(next);
    };
  }

  function fail(from: StreamSource) {
    if (from !== source || stopped) return;
    wasDown = true;
    onStream?.(true);
    failures++;
    if (failures <= FAILURE_LIMIT) onDown();
    cancelRetry = schedule(connect, retryMs);
    retryMs = Math.min(retryMs * 2, RETRY_MAX_MS);
  }

  connect();
  const stopShown = onShown(() => {
    if (!stopped) onUp();
  });
  return () => {
    stopped = true;
    stopShown();
    cancelRetry?.();
    source?.close();
  };
}
