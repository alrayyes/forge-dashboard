// The job lists of the pull requests and branches a page has open ride the
// dashboard stream as named "run" events, one for each workflow run attempt. A
// page says which lists it wants by posting its watch, and the server sends
// them again on every change, so no board polls them or decides when to ask.
// The page keeps the latest event for each run attempt and puts them together.

import type { ScheduledRow } from '#lib/features/scheduled-runs/index.js';
import type { Retyped, Schema, Unchecked } from './data/api.js';
import type { Check } from './data/pipeline-checks';
import { goToSignIn } from './data/sign-in.js';
import type { CiPillModel } from './ui/ci-pill-model';

// The dashboard stream takes this many watched subjects in one call; the server
// answers 400 for more (api/openapi.yaml, StreamWatchRequest). The Go const
// maxWatchedSubjects in internal/api/check_stream.go must change with it.
export const STREAM_SUBJECT_CAP = 8;

export type Subject = Schema<'CheckSubject'>;

// What the forge reported about one run attempt itself, as the server sent it.
// Each field is absent where the forge gave none. A check that belongs to no
// run has no entry.
export type RunFacts = Partial<
  Pick<Schema<'RunEvent'>, 'runId' | 'runAttempt' | 'startedAt' | 'completedAt'>
> &
  Retyped<
    'RunEvent',
    {
      // Kept as sent. Any string, so a word this page doesn't know still arrives.
      status?: string;
      conclusion?: string;
    }
  >;

// What a listener is told: the subject's job list and, beside it, the facts of
// the runs that reported any, or why there is no list.
// `partial` marks a list the server built from the facts deliveries gave,
// before its read of the forge finished (#7891): a listener that asked for
// those gets it first, and the complete list replaces it.
export type CheckFeedMessage =
  { checks: Check[]; runs?: RunFacts[]; partial?: true } | { error: string };

type Listener = (message: CheckFeedMessage) => void;

// What the dialog's header and empty list say, where they can change with each
// read: a source's newer run has its own time, commit and outcome.
export type ChecksHeading = {
  subtitle: string;
  pill: CiPillModel;
  emptyText: string;
  runUrl?: string;
  // The run listed, when a source's list can move on to a newer one.
  runId?: number;
};

// What a source's own control is drawn with, above its list.
export type SourceControlProps = {
  row: ScheduledRow;
  runId?: number;
  onQueued: () => void;
};

export type SourceMessage = CheckFeedMessage & { heading?: ChecksHeading };

// Where the dialog gets a job list that the stream doesn't carry.
export type ChecksSource = {
  // Reads now and keeps reading until the returned function is called.
  watch(listener: (message: SourceMessage) => void): () => void;
  // Reads again; false when there was no list.
  refresh(): Promise<boolean>;
};

// The part of an EventSource this needs, so a test can stand in for it.
export type FeedSource = {
  addEventListener(
    type: 'open' | 'error' | 'run',
    listener: (event: { data?: string }) => void,
  ): void;
  readyState: number;
};

type Options = {
  newId?: () => string;
  // Posts the watch body and answers the HTTP status.
  // A bare status, or the status with the error body's `code`.
  post?: (body: string) => Promise<number | WatchAnswer>;
  // Places the wait before a new stream is opened, as setTimeout does.
  schedule?: (fn: () => void, ms: number) => void;
  random?: () => number;
  unauthorized?: () => void;
  // How long refresh() waits for the list before giving up.
  timeoutMs?: number;
};

type WatchAnswer = { status: number; code?: string };

// The refusal that says the server has no stream by this id, as after a
// restart (#7762). Only this code means "open a new stream".
const STREAM_UNKNOWN = 'stream_unknown';
// The wait before a new stream starts at this ceiling, doubles, and stops at
// the cap. Each wait is a random part of the ceiling, so open tabs spread out.
const RESUBSCRIBE_BASE_MS = 1000;
const RESUBSCRIBE_CAP_MS = 30000;

const WATCH_URL = '/api/v1/dashboard/stream/watch';
const DOWN = 'the live connection is down';
const SILENT = 'no answer from the server';
const OPEN = 1;
const OPEN_WAIT = 3;
const CLOSED = 2;

type Held = { checks: Check[]; facts?: RunFacts };

const FACTS = ['status', 'conclusion', 'startedAt', 'completedAt'] as const;

// The run's own facts off an event, kept as sent, with the ids that say which
// run they belong to. None when the event carried no fact.
function factsOf(body: RunFacts): RunFacts | undefined {
  if (!FACTS.some((name) => body[name])) return undefined;
  const facts: RunFacts = {};
  if (body.runId) facts.runId = body.runId;
  if (body.runAttempt) facts.runAttempt = body.runAttempt;
  for (const name of FACTS) if (body[name]) facts[name] = body[name];
  return facts;
}

function messageOf(held: Map<string, Held>, partial = false): CheckFeedMessage {
  const all = [...held.values()];
  const facts = all.flatMap((h) => (h.facts ? [h.facts] : []));
  const checks = all.flatMap((h) => h.checks);
  return {
    checks,
    ...(facts.length > 0 ? { runs: facts } : {}),
    ...(partial ? { partial: true as const } : {}),
  };
}

const keyOf = (s: Subject) =>
  `${s.kind}|${s.forge}|${s.fullName}|${s.number ?? 0}`;

async function postWatch(body: string): Promise<WatchAnswer> {
  const response = await fetch(WATCH_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body,
  });
  if (response.status !== 404) return { status: response.status };
  const error = (await response
    .json()
    .catch(() => null)) as Unchecked<'Error'> | null;
  return {
    status: 404,
    ...(typeof error?.code === 'string' ? { code: error.code } : {}),
  };
}

export function createCheckFeed({
  newId = () => crypto.randomUUID(),
  post = postWatch,
  unauthorized = goToSignIn,
  timeoutMs = 10000,
  schedule = (fn, ms) => void setTimeout(fn, ms),
  random = Math.random,
}: Options = {}) {
  let streamId = newId();
  const resubscribers = new Set<() => void>();
  let resubscribeTries = 0;
  let resubscribing = false;
  const subjects = new Map<string, Subject>();
  const listeners = new Map<string, Set<Listener>>();
  // Refreshes waiting on an answer, apart from the dialogs that watch: a
  // dialog closing must not look like a watcher still there.
  const waiters = new Map<string, Set<Listener>>();
  // The latest event of each run attempt, by subject and then by the key the
  // server gave the attempt. A rerun has a new key and the old one goes.
  const runs = new Map<string, Map<string, Held>>();
  // The subjects whose listing has reached its last event, so the runs held
  // for them are the whole list and a listener that joins late can be handed it.
  const listed = new Set<string>();
  // The subjects whose held list is a partial one, so only a listener that
  // asked for those is handed it. The listing that completes it clears this.
  const partials = new Set<string>();
  // The listeners that asked for partial lists. Every other one hears only
  // complete lists, so a pill or a row never draws a start as the answer.
  const wantsPartial = new WeakSet<Listener>();
  // Why a subject has no list, for the same late listener.
  const failed = new Map<string, string>();
  // The subjects whose list is in doubt since a refused watch or a dropped
  // stream, each with the wait before its listeners are told.
  const overdue = new Map<string, ReturnType<typeof setTimeout>>();
  let open = false;
  // The server said it has no such stream, so every watch still queued would
  // be refused too. The stream's next open sends the latest one (#7504).
  let gone = false;
  // Counts the times the stream opened, so a refusal of an older post can't
  // latch on a newer one.
  let opened = 0;
  let source: FeedSource | null = null;
  // Posts go one at a time, so a stale watch can't land after a newer one.
  let queue: Promise<unknown> = Promise.resolve();

  // How long a watch waits for its list before it says nothing came. On an
  // open stream the server lists a subject only after its forge call, which can
  // run long right after a merge, so the wait is longer there (#7670).
  function silenceWait() {
    return open ? timeoutMs * OPEN_WAIT : timeoutMs;
  }

  function settle(key: string) {
    clearTimeout(overdue.get(key));
    overdue.delete(key);
  }

  // A reconnect refuses a watch or drops the stream for a moment, and the
  // watch goes again when the stream opens. So say the connection is down
  // only if no list follows in time (#7123).
  function doubt() {
    for (const key of new Set([...listeners.keys(), ...waiters.keys()])) {
      // A refresh leaves its emptied set behind, and nobody is waiting on it.
      if (!listeners.has(key) && !waiters.get(key)?.size) continue;
      if (overdue.has(key)) continue;
      overdue.set(
        key,
        setTimeout(() => {
          overdue.delete(key);
          tell(key, { error: DOWN });
        }, timeoutMs),
      );
    }
  }

  function tell(key: string, message: CheckFeedMessage) {
    settle(key);
    const partial = 'partial' in message;
    for (const map of [listeners, waiters])
      for (const listener of [...(map.get(key) ?? [])])
        if (!partial || wantsPartial.has(listener)) listener(message);
  }

  // A stream that closed for good will not answer. One not attached yet
  // may: the page opens it after its tools and dialogs are ready.
  function unavailable() {
    return !open && source?.readyState === CLOSED;
  }

  // Files the attempt an event names: no key is a fresh listing, a gone key
  // retires the attempt, any other replaces it.
  function keep(
    held: Map<string, Held>,
    body: Subject &
      RunFacts &
      Pick<Schema<'RunEvent'>, 'key' | 'gone'> &
      Retyped<'RunEvent', { checks?: Check[] | null }>,
  ) {
    if (!body.key) held.clear();
    else if (body.gone) held.delete(body.key);
    else
      held.set(body.key, {
        checks: body.checks ?? [],
        facts: factsOf(body),
      });
  }

  function markPartial(key: string, on: boolean) {
    if (on) partials.add(key);
    else partials.delete(key);
  }

  // Files one "run" event: an error ends the subject's list, a key adds or
  // retires an attempt, and the last event of a listing tells the listeners.
  function onRun(event: { data?: string }) {
    let body: Subject &
      RunFacts &
      Pick<Schema<'RunEvent'>, 'key' | 'gone' | 'final' | 'error' | 'partial'> &
      Retyped<'RunEvent', { checks?: Check[] | null }>;
    try {
      body = JSON.parse(event.data ?? '');
    } catch {
      return;
    }
    const subject = keyOf(body);
    // An event that outlived its watchers has nobody to tell, and must
    // not leave an entry behind.
    if (!listeners.has(subject) && !waiters.get(subject)?.size) return;
    if (body.error) {
      // The next listing starts from empty, since it names every run.
      runs.delete(subject);
      listed.delete(subject);
      partials.delete(subject);
      failed.set(subject, body.error);
      tell(subject, { error: body.error });
      return;
    }
    const held = runs.get(subject) ?? new Map<string, Held>();
    runs.set(subject, held);
    keep(held, body);
    // A listing is told once, at its last event, so a page is not
    // redrawn for every run in it.
    if (body.final) {
      listed.add(subject);
      failed.delete(subject);
      markPartial(subject, body.partial === true);
      tell(subject, messageOf(held, body.partial === true));
    } else {
      // Under way, what is held is part old and part new, or an error the
      // listing replaces: not an answer to hand a listener that joins now.
      listed.delete(subject);
      partials.delete(subject);
      failed.delete(subject);
    }
  }

  // One queued watch: skipped if the server already said the stream is gone
  // (its subjects are still in doubt), else posted and its answer acted on.
  async function deliver(body: string) {
    if (gone) {
      doubt();
      return;
    }
    const since = opened;
    let status = 0;
    let code: string | undefined;
    try {
      const answer = await post(body);
      if (typeof answer === 'number') status = answer;
      else ({ status, code } = answer);
    } catch {
      // Treated as a refusal below.
    }
    if (status === 401) {
      unauthorized();
      return;
    }
    if (status === 404 && since === opened) {
      gone = true;
      if (code === STREAM_UNKNOWN) resubscribe();
    }
    if (status === 204) resubscribeTries = 0;
    if (status !== 204) doubt();
  }

  // The server forgot this stream. After a random, growing wait, the page's
  // stream owner opens a new one under a new id, which posts the watch again.
  function resubscribe() {
    if (resubscribing) return;
    resubscribing = true;
    const ceiling = Math.min(
      RESUBSCRIBE_CAP_MS,
      RESUBSCRIBE_BASE_MS * 2 ** resubscribeTries++,
    );
    schedule(
      () => {
        resubscribing = false;
        streamId = newId();
        for (const reopen of [...resubscribers]) reopen();
      },
      Math.round(random() * ceiling),
    );
  }

  function send(refresh: boolean) {
    if (!open) return;
    if (gone) {
      doubt();
      return;
    }
    const body = JSON.stringify({
      streamId,
      subjects: [...subjects.values()],
      // A spread isn't checked for unknown names, so it is checked itself.
      ...(refresh
        ? ({ refresh: true } satisfies Partial<Schema<'StreamWatchRequest'>>)
        : {}),
    } satisfies Schema<'StreamWatchRequest'>);
    queue = queue.then(() => deliver(body));
  }

  return {
    // The stream URL with this feed's id on it, so the server can tell which
    // connection a watch is for.
    streamUrl(url: string): string {
      return `${url}${url.includes('?') ? '&' : '?'}sid=${streamId}`;
    },

    // Called when a new stream is wanted, after streamUrl has a new id. The
    // owner closes the old stream and opens another. Returns how to stop.
    onResubscribe(reopen: () => void): () => void {
      resubscribers.add(reopen);
      return () => resubscribers.delete(reopen);
    },

    // Follows the stream's events. The server forgets a watch when its
    // stream goes, so the watch is posted again on every open.
    attach(next: FeedSource) {
      source = next;
      open = next.readyState === OPEN;
      gone = false;
      opened++;
      if (open && subjects.size > 0) send(false);
      // A new connection starts with the server remembering nothing it sent,
      // so it can't retire a run this page still holds. Start from empty on
      // both sides of a break.
      next.addEventListener('open', () => {
        open = true;
        gone = false;
        opened++;
        runs.clear();
        listed.clear();
        partials.clear();
        failed.clear();
        if (subjects.size > 0) send(false);
      });
      next.addEventListener('error', () => {
        if (next.readyState !== OPEN) open = false;
        runs.clear();
        listed.clear();
        partials.clear();
        failed.clear();
        if (next.readyState !== CLOSED) doubt();
        else
          for (const key of new Set([...listeners.keys(), ...waiters.keys()]))
            tell(key, { error: DOWN });
      });
      next.addEventListener('run', onRun);
    },

    // Whether a watch for the subject is held, so its list is on the way or
    // already here.
    watching(subject: Subject): boolean {
      return subjects.has(keyOf(subject));
    },

    // Wants the subject's list. Returns the unsubscribe. A caller that is about
    // to ask for a fresh list sets `fresh`, so it isn't handed the one held.
    watch(
      subject: Subject,
      follower: Listener,
      {
        fresh: wantsFresh = false,
        partial: acceptsPartial = false,
      }: { fresh?: boolean; partial?: boolean } = {},
    ): () => void {
      const key = keyOf(subject);
      const set = listeners.get(key) ?? new Set<Listener>();
      // A stream still connecting is not closed, so nothing says it won't
      // answer. Say so after a bounded wait; a list that comes later still
      // gets through.
      const timer = setTimeout(() => {
        // A list in doubt has its own wait, and says more when it ends.
        if (!overdue.has(key)) follower({ error: SILENT });
      }, silenceWait());
      const listener: Listener = (message) => {
        clearTimeout(timer);
        follower(message);
      };
      if (acceptsPartial) wantsPartial.add(listener);
      set.add(listener);
      listeners.set(key, set);
      const fresh = !subjects.has(key);
      subjects.set(key, subject);
      if (fresh) send(false);
      // The server lists a subject to its first watcher, and again only when it
      // changes. A listener joining one already answered is handed the answer.
      else if (!wantsFresh && (listed.has(key) || failed.has(key)))
        queueMicrotask(() => {
          if (!set.has(listener)) return;
          const held = runs.get(key);
          const why = failed.get(key);
          if (why !== undefined) listener({ error: why });
          // A partial list is for a listener that asked; the others wait for
          // the complete one.
          else if (held && (!partials.has(key) || acceptsPartial))
            listener(messageOf(held, partials.has(key)));
        });
      // A list can't come without a stream, so say so rather than wait.
      if (unavailable())
        void Promise.resolve().then(() => listener({ error: DOWN }));
      return () => {
        clearTimeout(timer);
        set.delete(listener);
        if (set.size > 0) return;
        listeners.delete(key);
        settle(key);
        subjects.delete(key);
        runs.delete(key);
        listed.delete(key);
        partials.delete(key);
        failed.delete(key);
        send(false);
      };
    },

    // Asks the server to list the subject again, for when the page knows it
    // changed something. Resolves true once a fresh list arrives, false if it
    // failed or never came.
    async refresh(subject: Subject): Promise<boolean> {
      if (unavailable()) return false;
      const key = keyOf(subject);
      return new Promise((resolve) => {
        let timer: ReturnType<typeof setTimeout> | undefined;
        const listener: Listener = (message) => {
          clearTimeout(timer);
          waiters.get(key)?.delete(listener);
          resolve(!('error' in message));
        };
        const set = waiters.get(key) ?? new Set<Listener>();
        set.add(listener);
        waiters.set(key, set);
        timer = setTimeout(() => {
          set.delete(listener);
          resolve(false);
        }, timeoutMs);
        send(true);
      });
    },

    // The subject's list once, for a caller that wants the answer rather than
    // to follow it. Watches the subject for as long as the answer takes.
    read(subject: Subject): Promise<CheckFeedMessage> {
      if (unavailable()) return Promise.resolve({ error: DOWN });
      const watched = subjects.has(keyOf(subject));
      return new Promise((resolve) => {
        let stop = () => {};
        const finish = (message: CheckFeedMessage) => {
          clearTimeout(timer);
          stop();
          resolve(message);
        };
        const timer = setTimeout(
          () => finish({ error: SILENT }),
          silenceWait(),
        );
        stop = this.watch(subject, finish, { fresh: true });
        // Already watched, so nothing new is sent unless asked for.
        if (watched) send(true);
      });
    },
  };
}

// One feed for the page, shared by the stream owner that attaches it and the
// dialog that watches through it.
export const checkFeed = createCheckFeed();
