// Everything that brings a dashboard snapshot to the page: the first read, the
// poll at the interval the server advises, the forced re-reads and the
// Server-Sent Events stream. What they get goes to one `apply`, except
// forcedSnapshot, which returns it for the caller to judge first. The merge
// action's ambiguous-outcome path still posts a refresh of its own.
import { BackendStatusError } from '../dashboard-read-error';
import { BACKGROUND_READ_HEADER } from '../presence-browser';
import { adviseReadIntervalMs } from '../read-interval';
import type { Unchecked } from './api.js';
import {
  applyBoardFacts,
  applySubjectEvent,
  type StreamSnapshot,
  type SubjectEvent,
} from './subject-events';

const DASHBOARD = '/api/v1/dashboard';
const REFRESH = '/api/v1/dashboard/refresh';
const STREAM = '/api/v1/dashboard/stream';

const READ_TIMEOUT_MS = 20_000;
const STREAM_RETRY_MS = 2000;
const STREAM_RETRY_MAX_MS = 30_000;
// Consecutive closes; retries stop at the limit until a read answers.
const STREAM_FAILURE_LIMIT = 5;

type Timer = ReturnType<typeof setTimeout>;

// The browser as the feed uses it. Each default looks the global up when it is
// called, so a clock or a stub installed later still applies.
export type FeedEnv = {
  fetch(url: string, init: RequestInit): Promise<Response>;
  setTimeout(fn: () => void, ms: number): Timer;
  clearTimeout(timer: Timer | undefined): void;
  now(): number;
  EventSource(): typeof EventSource | undefined;
  // Calls fn when a hidden tab is shown again; returns how to stop.
  onShown?(fn: () => void): () => void;
};

const browser: FeedEnv = {
  fetch: (url, init) => fetch(url, init),
  // The page's own timers, not AbortSignal.timeout, so the clock the tests
  // control drives the read timeout too.
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (timer) => clearTimeout(timer),
  now: () => Date.now(),
  EventSource: () => globalThis.EventSource,
  onShown: (fn) => {
    if (typeof document === 'undefined') return () => {};
    const shown = () => {
      if (!document.hidden) fn();
    };
    document.addEventListener('visibilitychange', shown);
    return () => document.removeEventListener('visibilitychange', shown);
  },
};

export type FeedPage<S> = {
  // The URL with the viewer's drafts choice on it.
  withDrafts(url: string): string;
  draftsOn(): boolean;
  // Whether the last snapshot named a forge, so there is something to stream.
  hasForges(): boolean;
  apply(data: S, userAsked?: boolean, startedSeq?: number): void;
  readFailed(err: Error, timedOut: boolean, retry: () => void): void;
  sessionExpired(): void;
  streamUrl(url: string): string;
  attachStream(source: EventSource): void;
  // The server forgot the stream's id (#7762): `reopen` is wanted when a new
  // stream should open. Returns how to stop listening.
  streamForgotten?(reopen: () => void): () => void;
  // The server said it is restarting (true), or the stream is back (false).
  // Called only when that changes. A page that doesn't care leaves it out.
  restarting?(on: boolean): void;
  // The server answered, by a read or on the stream (#6135).
  heard?(intervalSeconds: number): void;
  // The stream errored (true), or opened (false).
  streamDown?(down: boolean): void;
};

// Wraps the drawing a forced read causes, to keep focus where it is.
type Around = (draw: () => void) => void;
const plain: Around = (draw) => draw();

export function createDashboardFeed<S>(
  page: FeedPage<S>,
  env: FeedEnv = browser,
) {
  let stopped = false;
  const stopForgotten = page.streamForgotten?.(() => reopenStream());
  // The newest snapshot handed to the page, which a stream event is applied to.
  let current: S | undefined;
  const heard = () => page.heard?.(readIntervalMs / 1000);
  const deliver = (data: S, userAsked?: boolean, startedSeq?: number) => {
    heard();
    current = data;
    page.apply(data, userAsked, startedSeq);
  };
  // Changes the held snapshot by what the server has just accepted, so a later
  // stream event is not applied to one that still says otherwise.
  const amend = (change: (snapshot: StreamSnapshot) => StreamSnapshot) => {
    if (current === undefined) return;
    current = change(current as unknown as StreamSnapshot) as unknown as S;
    page.apply(current, true);
  };
  // How long to wait between reads of the snapshot. The server says so in
  // every snapshot (readIntervalSeconds, #809), so the page keeps no interval
  // of its own; this is only the wait before the first answer has arrived,
  // e.g. when that first read failed.
  let readIntervalMs = 10_000;
  // Counts the snapshot fetches started so far, so a queued bot rebase can
  // tell a fetch begun before its click from one begun after (#691).
  let requestSeq = 0;
  // When the background poll next fires.
  let nextPollAt = env.now() + readIntervalMs;
  let pollTimer: Timer | undefined;
  let pollReadInFlight = false;

  function readSnapshot(signal?: AbortSignal, fromPoll = false): Promise<S> {
    return env
      .fetch(page.withDrafts(DASHBOARD), {
        // The poll's own timed read says nothing about a person being here.
        headers: {
          Accept: 'application/json',
          ...(fromPoll ? BACKGROUND_READ_HEADER : {}),
        },
        signal,
      })
      .then((res) => {
        if (res.status === 401) {
          page.sessionExpired();
          throw new Error('session expired');
        }
        if (!res.ok) throw new BackendStatusError(res.status);
        return res.json() as Promise<S>;
      });
  }

  function refresh(userAsked = false, fromPoll = false) {
    const seq = ++requestSeq;
    if (fromPoll) pollReadInFlight = true;
    // The next poll is timed from this one's answer or failure, so a server
    // that holds the read never has two of the poll's reads in flight.
    // Neither the first read nor a poll may hang for good: a half-open
    // connection leaves fetch pending, which would keep the skeleton up and
    // stop the poll. The server holds a read for 15 s at most. A read the
    // user asked for keeps its own behaviour.
    const abort = userAsked ? undefined : new AbortController();
    const abortTimer = abort
      ? env.setTimeout(() => abort.abort(), READ_TIMEOUT_MS)
      : undefined;
    const settled = () => {
      env.clearTimeout(abortTimer);
      if (!fromPoll) return;
      pollReadInFlight = false;
      if (!stopped) schedulePoll();
    };
    readSnapshot(abort?.signal, fromPoll)
      .then((data) => {
        deliver(data, userAsked, seq);
        streamFailures = 0;
        ensureStream();
        armFirstPoll();
        settled();
      })
      .catch((err: Error) => {
        page.readFailed(err, !!abort?.signal.aborted, () => refresh(true));
        armFirstPoll();
        settled();
      });
  }

  // The first poll is armed when the first request ends, answered or failed,
  // not at load: the server can hold that request for 15 s on a cold start,
  // and a timer started at load would send a second held request meanwhile.
  function armFirstPoll() {
    if (stopped || pollTimer !== undefined) return;
    schedulePoll();
  }

  function schedulePoll() {
    env.clearTimeout(pollTimer);
    nextPollAt = env.now() + readIntervalMs;
    pollTimer = env.setTimeout(() => {
      // A re-arm by new advice can land while a poll read is out; that read's
      // answer arms the next one.
      if (pollReadInFlight) return;
      refresh(false, true);
    }, readIntervalMs);
  }

  // Follows the server's advice, and only re-arms when it changes, so a
  // snapshot that arrives between polls doesn't push the next one back.
  function followReadInterval(seconds: number | undefined) {
    const next = adviseReadIntervalMs(seconds, readIntervalMs);
    if (next === readIntervalMs) return;
    readIntervalMs = next;
    schedulePoll();
  }

  // A real re-fetch from the forges, unlike the GET the poll reads, which only
  // returns the server's cached snapshot.
  // `reread` is the Refresh button's: the server then reads advisories and
  // branch rules again. A read after an action leaves them cached.
  function postRefresh(reread = false): Promise<Response> {
    return env.fetch(page.withDrafts(REFRESH), {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        ...(reread ? { 'Content-Type': 'application/json' } : {}),
      },
      ...(reread ? { body: JSON.stringify({ reread }) } : {}),
    });
  }

  // null when the server refused.
  function forcedSnapshot(): Promise<S | null> {
    return postRefresh().then((res) =>
      res.ok ? (res.json() as Promise<S>) : null,
    );
  }

  // A forced re-read whose failure is not worth saying: the poll follows.
  // userAsked false lets the rows wait for the pointer to leave before moving.
  // Inside the server's refresh cooldown the answer is the old snapshot, which
  // would bring back what an action just took off, so ask again after the wait
  // (#6431).
  function refreshQuietly(
    around: Around = plain,
    userAsked = true,
    again = true,
  ): Promise<void> {
    const seq = ++requestSeq;
    return postRefresh()
      .then(async (res) => {
        if (!res.ok) return;
        const wait = Number.parseInt(res.headers.get('Retry-After') ?? '', 10);
        if (again && wait >= 1) {
          await new Promise<void>((done) => env.setTimeout(done, wait * 1000));
          if (!stopped) await refreshQuietly(around, userAsked, false);
          return;
        }
        const data = (await res.json()) as S;
        around(() => deliver(data, userAsked, seq));
      })
      .catch(() => {});
  }

  // Resolves to how many seconds the server wants this client to wait before
  // forcing another one: the Retry-After of an answer given inside the refresh
  // cooldown, which carries the current snapshot instead of a fetch. undefined
  // when the server did fetch.
  function refreshNow(around: Around = plain): Promise<number | undefined> {
    const seq = ++requestSeq;
    return postRefresh(true).then((res) => {
      if (res.status === 401) {
        page.sessionExpired();
        throw new Error('session expired');
      }
      if (!res.ok) throw new Error(`backend answered ${res.status}`);
      const wait = Number.parseInt(res.headers.get('Retry-After') ?? '', 10);
      return res.json().then((data: S) => {
        around(() => deliver(data, true, seq));
        return wait >= 1 ? wait : undefined;
      });
    });
  }

  // One read, applied and returned, for a caller that wants the data itself.
  // `background` is the page reading on its own, with nobody asking.
  async function read(background = false): Promise<S> {
    const seq = ++requestSeq;
    const data = await readSnapshot(undefined, background);
    deliver(data, false, seq);
    return data;
  }

  // Live updates over Server-Sent Events, on top of the poll. The poll keeps
  // running unconditionally: this only ever makes the dashboard update sooner
  // than the next one, never a replacement for it. A browser or proxy that
  // can't hold this connection open just never benefits from it: EventSource
  // retries a dropped connection on its own (not a non-200, see below), and if
  // it never connects at all the poll still keeps the data fresh. The stream
  // reads includeDrafts once, when it opens, so a changed choice reopens it
  // (#791).
  //
  // It opens after the first poll has answered with something to stream: the
  // server answers 404 until it runs a background refresh for the user, and
  // EventSource never retries a non-200, so opening it earlier (or for a user
  // with no forge configured) logged a console error and lost the live updates
  // for good (#1569). One that did close is opened again after a backoff, and
  // the next poll that finds it closed does too.
  let eventSource: EventSource | null = null;
  let streamDrafts = false;
  let streamTimer: Timer | undefined;
  let streamRetryMs = STREAM_RETRY_MS;
  let streamFailures = 0;

  function ensureStream() {
    if (stopped || streamTimer) return;
    if (!page.hasForges() || streamFailures >= STREAM_FAILURE_LIMIT) return;
    if (eventSource && eventSource.readyState !== env.EventSource()?.CLOSED) {
      return;
    }
    openStream();
  }

  // Set by the server's `restarting` event, cleared when a stream opens again.
  let restarting = false;
  function setRestarting(on: boolean) {
    if (restarting === on) return;
    restarting = on;
    page.restarting?.(on);
  }

  function openStream() {
    const Source = env.EventSource();
    if (!Source) return;
    eventSource?.close();
    streamDrafts = page.draftsOn();
    const source = new Source(page.streamUrl(page.withDrafts(STREAM)));
    eventSource = source;
    page.attachStream(source);
    source.onopen = () => {
      page.streamDown?.(false);
      setRestarting(false);
      streamRetryMs = STREAM_RETRY_MS;
      streamFailures = 0;
    };
    source.onerror = () => {
      // CONNECTING means the browser is retrying on its own. CLOSED means it
      // gave up, as it does for any non-200 answer.
      if (source !== eventSource) return;
      page.streamDown?.(true);
      if (source.readyState !== Source.CLOSED) return;
      streamFailures++;
      env.clearTimeout(streamTimer);
      streamTimer = env.setTimeout(() => {
        streamTimer = undefined;
        ensureStream();
      }, streamRetryMs);
      streamRetryMs = Math.min(streamRetryMs * 2, STREAM_RETRY_MAX_MS);
    };
    // The server sends a whole snapshot on connect and on reconnect only, and
    // names every change after it. So each whole snapshot is applied, including
    // the one a browser's own reconnect brings.
    source.onmessage = (event) => {
      try {
        deliver(JSON.parse(event.data));
      } catch {
        /* a malformed event here isn't worth surfacing over the working poll */
      }
    };
    // One event changes one subject, or the facts that belong to none. What
    // can't be read or applied is left for the next poll to put right.
    const apply = (
      change: (snapshot: StreamSnapshot, data: never) => StreamSnapshot,
      data: never,
    ) => {
      const base = current as unknown as StreamSnapshot;
      const next = change(base, data);
      if (next !== base) deliver(next as unknown as S);
      else heard();
    };
    const follow =
      (change: (snapshot: StreamSnapshot, data: never) => StreamSnapshot) =>
      (event: MessageEvent) => {
        if (current === undefined) return;
        try {
          const data = JSON.parse(event.data);
          if (data !== null && typeof data === 'object')
            apply(change, data as never);
        } catch {
          /* as above */
        }
      };
    source.addEventListener(
      'subject',
      follow((snapshot, data: SubjectEvent) =>
        applySubjectEvent(snapshot, data),
      ),
    );
    source.addEventListener(
      'board',
      follow((snapshot, data: Parameters<typeof applyBoardFacts>[1]) =>
        applyBoardFacts(snapshot, data),
      ),
    );
    // Sent once, last, as the server drains. Only the exact payload counts: an
    // absent or different one leaves the page behaving as it did without it.
    source.addEventListener('restarting', (event) => {
      try {
        const data: Unchecked<'RestartingEvent'> | null = JSON.parse(
          (event as MessageEvent).data,
        );
        const keys =
          data !== null && typeof data === 'object' ? Object.keys(data) : [];
        if (keys.length === 1 && data?.restarting === true) setRestarting(true);
      } catch {
        /* as above */
      }
    });
  }

  // The server forgot the stream's id: close the stream and open another.
  function reopenStream() {
    if (stopped || !page.hasForges()) return;
    env.clearTimeout(streamTimer);
    streamTimer = undefined;
    openStream();
  }

  // A saved choice that arrives after the first fetch (the server's copy
  // beating a stale cookie) needs the data and the stream redone.
  function draftsChanged() {
    if (page.draftsOn() === streamDrafts) return;
    if (page.hasForges()) openStream();
    refresh(true);
  }

  let stopShown: (() => void) | undefined;

  return {
    // The number of the latest snapshot fetch started.
    get seq(): number {
      return requestSeq;
    },
    get nextPollAt(): number {
      return nextPollAt;
    },
    start: () => {
      refresh();
      // A browser may throttle or freeze the timers and the stream of a hidden
      // tab, so a tab shown again reads at once, as the poll does (#6434).
      stopShown = env.onShown?.(() => {
        if (!stopped && !pollReadInFlight) refresh(false, true);
      });
    },
    followReadInterval,
    forcedSnapshot,
    refreshQuietly,
    amend,
    refreshNow,
    read,
    draftsChanged,
    stop() {
      stopped = true;
      stopForgotten?.();
      stopShown?.();
      env.clearTimeout(pollTimer);
      env.clearTimeout(streamTimer);
      eventSource?.close();
    },
  };
}
