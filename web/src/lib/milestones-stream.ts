// The Milestones page follows the dashboard stream only to know when to read
// its list again (#9141), so it keeps its own small follower: sharing the Main
// branches one puts another script on the dashboard's first load.

const STREAM_URL = '/api/v1/dashboard/stream';
const CLOSED = 2;
const RETRY_MIN_MS = 2000;
const RETRY_MAX_MS = 30000;
// Consecutive closes before the retries stop, as for the dashboard feed: a
// signed-out session is refused every time.
const FAILURE_LIMIT = 5;

// The part of an EventSource this needs, so a test can stand in for it.
type Source = {
  onopen: (() => void) | null;
  onmessage: (() => void) | null;
  onerror: (() => void) | null;
  readyState: number;
  close(): void;
  addEventListener(name: string, listener: () => void): void;
};

type Options = {
  open?: () => Source;
  schedule?: (fn: () => void, ms: number) => () => void;
};

function openStream(): Source {
  // An EventSource passes its handlers an event; these take none.
  return new EventSource(STREAM_URL) as unknown as Source;
}

function scheduleTimeout(fn: () => void, ms: number): () => void {
  const timer = setTimeout(fn, ms);
  return () => clearTimeout(timer);
}

// Calls read when the server says the list changed, and after the snapshot of
// each connection, which says nothing about what was missed. Call answered when
// a read succeeds, so a stream that was given up on is tried again, and stop on
// the way out.
export function followMilestones(
  read: () => void,
  { open = openStream, schedule = scheduleTimeout }: Options = {},
): { answered: () => void; stop: () => void } {
  let source: Source;
  let cancelRetry: (() => void) | null = null;
  let retryMs = RETRY_MIN_MS;
  let failures = 0;
  let stopped = false;

  function connect() {
    if (stopped) return;
    cancelRetry = null;
    source = open();
    source.onmessage = read;
    source.addEventListener('milestones', read);
    source.onopen = () => {
      retryMs = RETRY_MIN_MS;
      failures = 0;
    };
    // The browser reconnects by itself unless the stream closed, as it does on
    // any answer but 200: the server gives 404 until it runs a refresh.
    source.onerror = () => {
      if (source.readyState !== CLOSED) return;
      failures++;
      if (failures >= FAILURE_LIMIT) return;
      cancelRetry = schedule(connect, retryMs);
      retryMs = Math.min(retryMs * 2, RETRY_MAX_MS);
    };
  }

  connect();
  return {
    answered() {
      failures = 0;
      // A retry that is due will connect by itself.
      if (stopped || source.readyState !== CLOSED || cancelRetry) return;
      retryMs = RETRY_MIN_MS;
      connect();
    },
    stop() {
      stopped = true;
      cancelRetry?.();
      source.close();
    },
  };
}
