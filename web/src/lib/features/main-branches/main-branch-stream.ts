// The Main branches page follows the dashboard stream like the other pages:
// the whole snapshot on connect carries the page's rows as `mainBranches`, and
// `subject` and `board` events change them after that. The page keeps no poll
// of its own (#2884). GET /api/v1/main-branches is the one fallback read,
// asked for when the stream is down and again when it comes back, since a
// change in the gap would stay unseen.

import { checkFeed, type FeedSource } from '../../check-feed';
import type { Retyped, Schema } from '../../data/api.js';
import {
  applySubjectEvent,
  type StreamSnapshot,
  type SubjectEvent,
} from '../../data/subject-events.js';
import type { MainBranches } from '../../main-branches';

// The part of an EventSource this needs, so a test can stand in for it.
export type StreamSource = {
  onopen: (() => void) | null;
  onmessage: ((event: { data: string }) => void) | null;
  onerror: (() => void) | null;
  readyState: number;
  close(): void;
  addEventListener(
    name: string,
    listener: (event: { data: string }) => void,
  ): void;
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

export type PullRequest = Schema<'PullRequest'>;

type Follow = {
  open?: () => StreamSource;
  onPage: (page: MainBranches) => void;
  // The open pull requests, for the page that lists them (#9037). Asking for
  // them opens the stream with drafts, whose approvals the badge counts too.
  onPulls?: (pulls: PullRequest[]) => void;
  // The stream closed: read the page once, as the fallback.
  onDown: () => void;
  // The stream opened again after being down: read the page once, for what
  // changed in the gap.
  onUp: () => void;
  // The stream errored or did not open (true), or opened (false) (#6135).
  onStream?: (down: boolean) => void;
  // What needs the person changed: its list is not in the stream, so the page
  // reads it again.
  onNeedsYou?: () => void;
  schedule?: (fn: () => void, ms: number) => () => void;
  // A hidden tab is shown again (#6434): the stream may have been throttled or
  // frozen meanwhile, so the page is read once, as after a gap. Returns how to
  // stop listening.
  onShown?: (fn: () => void) => () => void;
  // The server forgot this stream's id (#7762): a new stream is wanted at once.
  // Returns how to stop listening.
  onResubscribe?: (fn: () => void) => () => void;
};

function openDashboardStream(query: string): StreamSource {
  // An EventSource passes its handlers an event; these take none they use.
  const source = new EventSource(
    checkFeed.streamUrl(`/api/v1/dashboard/stream${query}`),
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

// The pull requests as the stream describes them: the list of the snapshot,
// then each `subject` event about one folded into it.
function holdPulls(
  source: StreamSource,
  onPulls: (pulls: PullRequest[]) => void,
) {
  let held: StreamSnapshot | undefined;
  source.addEventListener('subject', (event) => {
    if (!held) return;
    try {
      const data: SubjectEvent | null = JSON.parse(event.data);
      if (data?.kind !== 'pullRequest') return;
      const next = applySubjectEvent(held, data);
      if (next === held) return;
      held = next;
      onPulls((next.pullRequests ?? []) as unknown as PullRequest[]);
    } catch {
      // A malformed event is not worth surfacing; the next one replaces it.
    }
  });
  return (snapshot: StreamSnapshot) => {
    held = snapshot;
    onPulls((snapshot.pullRequests ?? []) as unknown as PullRequest[]);
  };
}

// Hands onPage the page the stream describes: the whole snapshot sent on
// connect, then each `subject` or `board` event folded into it.
function holdPages(
  source: StreamSource,
  onPage: (page: MainBranches) => void,
  onSnapshot?: (snapshot: StreamSnapshot) => void,
) {
  // The whole snapshot comes on connect and reconnect; after it, a `subject`
  // event changes one row and a `board` event the forges and the time.
  let held: MainBranches | undefined;
  const hold = (page: MainBranches) => {
    held = page;
    onPage(page);
  };
  source.onmessage = (event) => {
    try {
      const message: Retyped<
        'Dashboard',
        { mainBranches?: MainBranches; pullRequests?: unknown[] }
      > | null = JSON.parse(event.data);
      if (message?.mainBranches) hold(message.mainBranches);
      if (message?.pullRequests)
        onSnapshot?.(message as unknown as StreamSnapshot);
    } catch {
      // A malformed event is not worth surfacing; the next one replaces it.
    }
  };
  const follow =
    (change: (page: MainBranches, data: never) => MainBranches) =>
    (event: { data: string }) => {
      if (!held) return;
      try {
        const data = JSON.parse(event.data);
        if (data === null || typeof data !== 'object') return;
        const page = change(held, data as never);
        if (page !== held) hold(page);
      } catch {
        // As above.
      }
    };
  source.addEventListener(
    'subject',
    follow((page, data: SubjectEvent) => {
      const base = { generatedAt: page.generatedAt, mainBranches: page };
      const done = applySubjectEvent(base as unknown as StreamSnapshot, data);
      return done === (base as unknown)
        ? page
        : (done.mainBranches as unknown as MainBranches);
    }),
  );
  source.addEventListener(
    'board',
    follow(
      (page, data: Pick<Schema<'BoardFacts'>, 'generatedAt' | 'forges'>) => ({
        ...page,
        generatedAt: data.generatedAt,
        forges: data.forges as MainBranches['forges'],
      }),
    ),
  );
}

// Opens the stream and hands each page to onPage. A stream that closed (the
// server answers 404 until it runs a refresh for the user, and EventSource
// never retries a non-200) is opened again after a wait that doubles, from 2s,
// up to 30s, and starts over once a connection opens. Returns the cleanup.
export function followMainBranchPage({
  open,
  onPage,
  onPulls,
  onDown,
  onUp,
  onStream,
  onNeedsYou,
  schedule = scheduleTimeout,
  onShown = onTabShown,
  onResubscribe = (fn) => checkFeed.onResubscribe(fn),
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
    const next =
      open?.() ?? openDashboardStream(onPulls ? '?includeDrafts=true' : '');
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
    holdPages(next, onPage, onPulls && holdPulls(next, onPulls));
    next.addEventListener('needsYou', () => onNeedsYou?.());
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
  const stopResubscribe = onResubscribe(() => {
    if (stopped) return;
    source?.close();
    cancelRetry?.();
    connect();
  });
  const stopShown = onShown(() => {
    if (!stopped) onUp();
  });
  return () => {
    stopped = true;
    stopShown();
    stopResubscribe();
    cancelRetry?.();
    source?.close();
  };
}
