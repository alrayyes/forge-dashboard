// Per-pull-request action feedback (#714): one entry per (pull request,
// action), a toast queue, and the one-line sentences a polite live region
// announces. Pure state, no DOM, so it survives the board rebuilding every
// row on each render and each new snapshot. feedback-ui.ts draws it.

import type { WaitKind } from './wait-chip';

export type ActionRef = { key: string; repo: string; number: number };

// What Copy puts on the clipboard for a failed action (#1323): the server's
// answer as it came, which the row never shows, with the action's context.
// `status` is null and `networkError` set when no answer arrived at all.
export type FailureDetails = {
  status: number | null;
  response?: unknown;
  networkError?: string;
  action: string;
  forge: string;
  repo: string;
  number?: number;
  // The row's state when it failed, from row-state-block.ts. Absent for a
  // failure on something that isn't a pull request row.
  state?: Record<string, unknown>;
  at: string;
};

export type FeedbackPhase =
  | 'working'
  | 'queued'
  // A bot rebase the bot has picked up, until CI shows as restarted (#707).
  | 'rebasing'
  | 'done'
  | 'failed'
  | 'expired';

// Set on a Dependabot/Renovate rebase request (#707): the row line then
// says the bot, not the dashboard's own refresh, is what's being waited on.
export type BotRequest = {
  // "Dependabot" or "Renovate".
  bot: string;
  // How the request reached the bot, in the words of the row line:
  // "comment" is a command comment, "label" the rebase label.
  trigger: 'comment' | 'label';
  // Dependabot reacted to the command comment with a thumbs-up (#1082), so
  // it is known to have received it.
  acknowledged?: boolean;
};

export type ActivityEntry = {
  // No toast or announcement unless it fails.
  hushed?: boolean;
  id: number;
  actionKey: string;
  ref: ActionRef;
  // What was asked for, e.g. "Update branch".
  label: string;
  // Which wait the row's chip draws while this is in flight (#1229).
  kind?: WaitKind;
  phase: FeedbackPhase;
  // Short status text for the row's inline line, e.g. "Queued".
  inline: string;
  // One-line sentence for toasts and the panel. Never repeats the
  // owner/repo#N reference, which both surfaces show on their own.
  message: string;
  startedAt: number;
  updatedAt: number;
  bot?: BotRequest;
  // Offered as "Retry" once the entry has failed or expired.
  retry?: () => void;
  canRetry: boolean;
  // What the retry button says instead of "Retry", where asking again
  // reads better (#1082).
  retryLabel?: string;
  // A link to the comment the request went out as, once the server has
  // found it (#1082).
  commentUrl?: string;
  // The failure is one that passes by itself: the request never reached the
  // server, or a forge answered 502, 503 or 504. Its row line clears itself
  // (#1206). A refusal that needs a person is not, and stays.
  transient?: boolean;
  // The row line has cleared itself. The entry stays in the store.
  inlineCleared?: boolean;
  // The raw answer behind a failure, for Copy (#1323).
  details?: FailureDetails;
};

export type ToastKind = 'success' | 'error';

export type Toast = {
  id: number;
  actionKey: string;
  // Absent for a notice that isn't about one pull request, such as a
  // rate limit resetting; `title` stands in for the reference then.
  ref?: ActionRef;
  title?: string;
  kind: ToastKind;
  message: string;
  retry?: () => void;
  details?: FailureDetails;
  // A notice's own button.
  action?: { label: string; run: () => void };
};

export type StartInput = {
  actionKey: string;
  ref: ActionRef;
  label: string;
  // None for an action whose control shows the wait itself (auto-merge, #6508).
  kind?: WaitKind;
  phase: 'working' | 'queued';
  inline: string;
  message: string;
  // Spoken once, if given. Never includes a countdown.
  announce?: string;
  bot?: BotRequest;
  // When the request was made, if that was before this page knew of it
  // (the server's requestedAt after a reload). Defaults to now.
  startedAt?: number;
  retry?: () => void;
};

export type UpdateInput = {
  phase?: FeedbackPhase;
  inline?: string;
  message?: string;
  toast?: boolean;
  announce?: string;
  canRetry?: boolean;
  acknowledged?: boolean;
  retryLabel?: string;
  commentUrl?: string;
  transient?: boolean;
  details?: FailureDetails;
};

export type NoticeInput = {
  title: string;
  message: string;
  // An error stays until dismissed.
  kind?: ToastKind;
  action?: Toast['action'];
  // Spoken once, if given. Never includes a countdown.
  announce?: string;
};

export const MAX_VISIBLE_TOASTS = 3;
// Keeps a long session's action history from growing without bound.
const MAX_ENTRIES = 40;

export function isFinished(phase: FeedbackPhase): boolean {
  return phase === 'done' || phase === 'failed' || phase === 'expired';
}

const PHASE_LABELS: Record<FeedbackPhase, string> = {
  working: 'In progress',
  queued: 'Queued',
  rebasing: 'Rebasing',
  done: 'Done',
  failed: 'Failed',
  expired: 'Timed out',
};

export type FeedbackStore = ReturnType<typeof createFeedbackStore>;

// Where finished entries are kept across a reload (#724). Only what
// sessionStorage offers, so a test can hand in a stand-in.
export type EntryStorage = Pick<Storage, 'getItem' | 'setItem'>;

export const ACTIVITY_STORAGE_KEY = 'forge-dashboard.activity';

// An entry as stored: what the panel and the row line show. The retry
// callback can't be stored, so a restored failure has no Retry.
type StoredEntry = Omit<ActivityEntry, 'id' | 'retry' | 'canRetry'>;

function isStoredEntry(value: unknown): value is StoredEntry {
  if (typeof value !== 'object' || value === null) return false;
  const e = value as Record<string, unknown>;
  const ref = e.ref as Record<string, unknown> | undefined;
  return (
    typeof e.actionKey === 'string' &&
    typeof e.label === 'string' &&
    typeof e.inline === 'string' &&
    typeof e.message === 'string' &&
    typeof e.startedAt === 'number' &&
    typeof e.updatedAt === 'number' &&
    typeof e.phase === 'string' &&
    e.phase in PHASE_LABELS &&
    isFinished(e.phase as FeedbackPhase) &&
    typeof ref?.key === 'string' &&
    typeof ref?.repo === 'string' &&
    typeof ref?.number === 'number'
  );
}

// Every storage call may throw (blocked, full, private window): the page
// then works as before, with an empty list.
function loadEntries(storage: EntryStorage | undefined): StoredEntry[] {
  if (!storage) return [];
  try {
    const parsed: unknown = JSON.parse(
      storage.getItem(ACTIVITY_STORAGE_KEY) ?? '[]',
    );
    return Array.isArray(parsed) ? parsed.filter(isStoredEntry) : [];
  } catch {
    return [];
  }
}

function saveEntries(
  storage: EntryStorage | undefined,
  entries: ActivityEntry[],
) {
  if (!storage) return;
  const finished: StoredEntry[] = entries
    .filter((e) => isFinished(e.phase))
    .map(({ id: _id, retry: _retry, canRetry: _canRetry, ...rest }) => rest);
  try {
    storage.setItem(ACTIVITY_STORAGE_KEY, JSON.stringify(finished));
  } catch {
    // Nothing to do: the list just doesn't survive this reload.
  }
}

// Finished entries are kept for the life of the tab, at most MAX_ENTRIES,
// until Clear finished. A request still queued isn't stored: the server
// carries it on the pull request (updateRequest) and the page rebuilds it.
export function createFeedbackStore(
  now: () => number = Date.now,
  storage?: EntryStorage,
) {
  let nextId = 1;
  // Insertion order, newest last.
  let entries: ActivityEntry[] = loadEntries(storage).map((e) => ({
    ...e,
    id: nextId++,
    canRetry: false,
  }));
  // Newest first.
  let toasts: Toast[] = [];
  let hushing = false;
  const listeners = new Set<() => void>();
  const announcers = new Set<(message: string) => void>();

  function emit() {
    saveEntries(storage, entries);
    for (const fn of Array.from(listeners)) fn();
  }

  function say(ref: ActionRef, text: string | undefined) {
    if (!text) return;
    const message = `${ref.repo}#${ref.number}: ${text}`;
    for (const fn of Array.from(announcers)) fn(message);
  }

  function find(actionKey: string): ActivityEntry | undefined {
    return entries.find((e) => e.actionKey === actionKey);
  }

  function pushToast(entry: ActivityEntry, kind: ToastKind) {
    // One action, one toast (#6185): a later state rewrites the one on
    // screen. A failure takes its place, as it stays and offers Retry.
    const shown = toasts.find(
      (t) => t.actionKey === entry.actionKey && t.kind === 'success',
    );
    if (shown && kind === 'success') {
      toasts = toasts.map((t) =>
        t === shown ? { ...t, message: entry.message } : t,
      );
      return;
    }
    toasts = toasts.filter((t) => t !== shown);
    toasts = [
      {
        id: nextId++,
        actionKey: entry.actionKey,
        ref: entry.ref,
        kind,
        message: entry.message,
        retry: kind === 'error' && entry.canRetry ? entry.retry : undefined,
        details: kind === 'error' ? entry.details : undefined,
      },
      ...toasts,
    ];
  }

  return {
    subscribe(fn: () => void): () => void {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    onAnnounce(fn: (message: string) => void): () => void {
      announcers.add(fn);
      return () => announcers.delete(fn);
    },

    // A new action on the same pull request replaces the earlier entry for
    // that action: a Retry reads as one story, not two.
    start(input: StartInput) {
      // Acting on the row again also retires its earlier failures: they
      // described an attempt that is no longer the latest (#752).
      entries = entries.filter(
        (e) =>
          e.actionKey !== input.actionKey &&
          (e.ref.key !== input.ref.key ||
            (e.phase !== 'failed' && e.phase !== 'expired')),
      );
      entries.push({
        id: nextId++,
        actionKey: input.actionKey,
        ref: input.ref,
        label: input.label,
        kind: input.kind,
        phase: input.phase,
        inline: input.inline,
        message: input.message,
        startedAt: input.startedAt ?? now(),
        updatedAt: now(),
        bot: input.bot,
        retry: input.retry,
        canRetry: false,
        hushed: hushing,
      });
      if (entries.length > MAX_ENTRIES) {
        const drop = entries.find((e) => isFinished(e.phase));
        if (drop) entries = entries.filter((e) => e !== drop);
      }
      say(input.ref, input.announce);
      emit();
    },

    // A change to an existing entry; `toast` raises a toast for the new
    // state, `announce` speaks once.
    update(actionKey: string, patch: UpdateInput) {
      const entry = find(actionKey);
      if (!entry) return;
      if (patch.phase) entry.phase = patch.phase;
      if (patch.inline !== undefined) entry.inline = patch.inline;
      if (patch.message !== undefined) entry.message = patch.message;
      if (patch.canRetry !== undefined) entry.canRetry = patch.canRetry;
      if (patch.retryLabel !== undefined) entry.retryLabel = patch.retryLabel;
      if (patch.commentUrl !== undefined) entry.commentUrl = patch.commentUrl;
      if (patch.transient !== undefined) entry.transient = patch.transient;
      if (patch.details !== undefined) entry.details = patch.details;
      if (patch.acknowledged !== undefined && entry.bot)
        entry.bot = { ...entry.bot, acknowledged: patch.acknowledged };
      entry.updatedAt = now();
      // A hushed action only speaks up when it goes wrong.
      const failed = entry.phase === 'failed' || entry.phase === 'expired';
      const silent = entry.hushed && !failed;
      if (patch.toast && !silent) {
        // Only a failure or a timeout is an error; a request the forge
        // accepted (still queued) reads as success too.
        pushToast(entry, failed ? 'error' : 'success');
      }
      if (!silent) say(entry.ref, patch.announce);
      emit();
    },

    // Actions started inside `send` are a bulk run's rows: the run's own line
    // reports them (#6190).
    quietly<T>(send: () => T): T {
      hushing = true;
      try {
        return send();
      } finally {
        hushing = false;
      }
    },

    // One polite sentence for the live region and nothing else: no toast,
    // no stored entry (an armed confirm step, say).
    announce(message: string) {
      for (const fn of Array.from(announcers)) fn(message);
    },

    // A toast that isn't tied to a pull request or a stored entry (a rate
    // limit that has reset, say). A new one replaces the last of its title.
    notify(input: NoticeInput) {
      toasts = [
        {
          id: nextId++,
          actionKey: `notice:${input.title}`,
          title: input.title,
          kind: input.kind ?? 'success',
          message: input.message,
          action: input.action,
        },
        ...toasts.filter((t) => t.actionKey !== `notice:${input.title}`),
      ];
      if (input.announce) {
        for (const fn of Array.from(announcers)) fn(input.announce);
      }
      emit();
    },

    // The row's failure line goes, the entry stays in the store, and nothing is
    // announced (#1206).
    clearInline(id: number) {
      const entry = entries.find((e) => e.id === id);
      if (!entry || entry.inlineCleared) return;
      entry.inlineCleared = true;
      emit();
    },

    // An action cancelled before it ran leaves no trace.
    drop(actionKey: string) {
      entries = entries.filter((e) => e.actionKey !== actionKey);
      emit();
    },

    // Drops the failed or timed-out entries on one pull request, except
    // the one named: a refusal that settles the row (already merged) makes
    // the earlier failures on it moot.
    dropFailedFor(prKey: string, exceptActionKey: string) {
      const before = entries.length;
      entries = entries.filter(
        (e) =>
          e.ref.key !== prKey ||
          e.actionKey === exceptActionKey ||
          (e.phase !== 'failed' && e.phase !== 'expired'),
      );
      if (entries.length !== before) emit();
    },

    // A failure on a pull request no longer in the snapshot (merged,
    // closed, gone) describes nothing the user can act on (#752).
    dropFailedExcept(openKeys: ReadonlySet<string>) {
      const before = entries.length;
      entries = entries.filter(
        (e) =>
          (e.phase !== 'failed' && e.phase !== 'expired') ||
          openKeys.has(e.ref.key),
      );
      if (entries.length !== before) emit();
    },

    dismissToast(id: number) {
      const before = toasts.length;
      toasts = toasts.filter((t) => t.id !== id);
      if (toasts.length !== before) emit();
    },

    // Newest first.
    entries(): ActivityEntry[] {
      return entries.slice().reverse();
    },
    entriesFor(prKey: string): ActivityEntry[] {
      return entries.filter((e) => e.ref.key === prKey).reverse();
    },
    toasts(): Toast[] {
      return toasts;
    },
    visibleToasts(): Toast[] {
      return toasts.slice(0, MAX_VISIBLE_TOASTS);
    },
    hasQueued(): boolean {
      return entries.some((e) => e.phase === 'queued');
    },
  };
}
