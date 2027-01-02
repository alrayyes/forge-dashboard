// The structured answer a refused pull request action carries
// (components.schemas.ActionError). The server decides why an action was
// refused by re-reading the pull request; this file only turns that answer
// into what the row, the toast and the row's state show. Every pull request
// action (Merge, Close, Update branch, Enable auto-merge, the Dependabot and
// Renovate rebases) renders its failures through here.

import type { Unchecked } from './data/api.js';
import { failureDetails } from './failure-details';
import type { ActionRef, FeedbackStore } from './feedback';
import { mergeGlyphElement } from './ui/check-glyphs';

export { failureDetails } from './failure-details';

import { PERMISSION_REASON } from './data/rate-limit';

export type ActionCode =
  | 'head_moved'
  | 'already_merged'
  | 'already_closed'
  | 'not_mergeable'
  | 'conflict'
  | 'behind'
  | 'checks_pending'
  | 'status_unknown'
  | 'checks_failing'
  | 'blocked_by_protection'
  | 'already_up_to_date'
  | 'already_requested'
  | 'auto_merge_not_allowed'
  | 'ready_to_merge'
  | 'label_missing'
  | 'not_reopenable'
  | 'permission'
  | 'rate_limited'
  | 'forge_error'
  | 'forge_unreachable'
  | 'not_rate_limited'
  | 'not_open'
  | 'stacked'
  | 'dependabot_unavailable'
  | 'rerun_unsupported'
  | 'run_too_large'
  | 'unsupported'
  | 'forge_refused'
  | 'unknown';

type ActionFailure = {
  status?: number;
  code: ActionCode;
  message: string;
  resetsAt?: string;
};

// A failed request, carrying the server's answer when there was one. A
// request that never got a response has no status and no code: that is the
// ambiguous-outcome case (#447), which callers handle separately.
export type ActionRequestError = Error & {
  status?: number;
  code?: ActionCode;
  // The response body as it arrived: the parsed JSON, or the text when it
  // wasn't JSON. Only Copy reads it (#1323); the row never shows it.
  raw?: unknown;
  // True when `message` is the server's own sentence, false when it is one of
  // the stock fallbacks below.
  fromServer?: boolean;
};

export type SettledState = 'merged' | 'closed';

export type ActionOutcome =
  // The pull request has nothing left to do: it is already merged or closed.
  | { kind: 'settled'; state: SettledState; message: string }
  // A refusal that waiting won't fix and clicking again won't help.
  | { kind: 'locked'; code: ActionCode; reason: string }
  // Anything else: show the reason, leave the action clickable. `transient`
  // is a failure that passes by itself (the request never got an answer, or
  // a forge answered 502, 503 or 504): its row line clears itself (#1206).
  | { kind: 'failed'; reason: string; transient?: boolean };

const CODES: ReadonlySet<string> = new Set<ActionCode>([
  'head_moved',
  'already_merged',
  'already_closed',
  'not_mergeable',
  'conflict',
  'behind',
  'checks_pending',
  'status_unknown',
  'checks_failing',
  'blocked_by_protection',
  'already_up_to_date',
  'already_requested',
  'auto_merge_not_allowed',
  'ready_to_merge',
  'label_missing',
  'not_reopenable',
  'permission',
  'rate_limited',
  'forge_error',
  'forge_unreachable',
  'not_rate_limited',
  'not_open',
  'stacked',
  'dependabot_unavailable',
  'rerun_unsupported',
  'run_too_large',
  'unsupported',
  'forge_refused',
  'unknown',
]);

const NO_REASON = 'The forge refused this action and gave no reason.';
const FORGE_UNAVAILABLE = "The forge didn't answer. Try again in a moment.";
// What a request that got no answer at all says. The browser's own string
// ("Failed to fetch") differs by browser and says nothing a person can use.
export const NETWORK_FAILURE = "Couldn't reach the server.";

// A failure that passes by itself, as opposed to a refusal that needs a
// person: nothing reached the server, or a forge in front of it timed out.
export function isTransientFailure(err: ActionRequestError): boolean {
  if (err.status === undefined) return true;
  return err.status === 502 || err.status === 503 || err.status === 504;
}

// What the row and the toast may say for a failure. Only the server's own
// `message` qualifies, and only if it reads as a sentence: the raw `error`
// string (internal prefixes, API paths, a swagger URL, JSON) stays in the
// server log. Anything else becomes one fallback sentence (#752).
function plainReason(
  body: Unchecked<'ActionError'> | null,
  status: number,
): { text: string; fromServer: boolean } {
  const message = typeof body?.message === 'string' ? body.message.trim() : '';
  if (message && !looksRaw(message)) return { text: message, fromServer: true };
  return {
    text:
      status === 502 || status === 503 || status === 504
        ? FORGE_UNAVAILABLE
        : NO_REASON,
    fromServer: false,
  };
}

function looksRaw(text: string): boolean {
  return /^dashboard:|\b(forgejo|github): |\/(api|repos)\/|https?:\/\/|^\s*[{[]/i.test(
    text,
  );
}

// Reads a non-2xx response into an error carrying the server's code. A body
// with no code (an old backend, a proxy's error page) reads as 'unknown'
// with whatever text it had, so a row never says only "failed".
export async function readActionFailure(
  res: Response,
): Promise<ActionRequestError> {
  let body: Unchecked<'ActionError'> | null = null;
  let raw: unknown;
  try {
    raw = await res.text();
    body = JSON.parse(raw as string);
    raw = body;
  } catch {
    body = null;
  }
  const code = (
    typeof body?.code === 'string' && CODES.has(body.code)
      ? body.code
      : 'unknown'
  ) as ActionCode;
  const reason = plainReason(body, res.status);
  const err: ActionRequestError = new Error(reason.text);
  err.fromServer = reason.fromServer;
  err.status = res.status;
  err.code = code;
  err.raw = raw;
  (err as Error & { resetsAt?: string }).resetsAt =
    typeof body?.resetsAt === 'string' ? body.resetsAt : undefined;
  return err;
}

// What a refusal means for the row. rateLimitedReason builds the sentence
// for a rate limit: it gets the server's resetsAt when there was one, and
// can fall back to the budget the last snapshot showed when there wasn't.
//
// retryable names the codes an action treats as passing by themselves, so
// the row keeps its button and offers Retry instead of locking. Rate limit
// and permission never are: they lock, with no Retry (#732, #734).
export function interpretActionFailure(
  err: ActionRequestError,
  rateLimitedReason: (resetsAt: string | undefined) => string,
  retryable: ReadonlySet<ActionCode> = new Set(),
): ActionOutcome {
  // No answer at all: say so in plain words, whatever string the browser gave.
  if (err.status === undefined && err.code === undefined)
    return { kind: 'failed', reason: NETWORK_FAILURE, transient: true };
  const code = err.code ?? 'unknown';
  if (retryable.has(code) && code !== 'permission' && code !== 'rate_limited')
    return { kind: 'failed', reason: err.message };
  switch (code) {
    case 'already_merged':
      return { kind: 'settled', state: 'merged', message: 'Already merged.' };
    case 'already_closed':
      return { kind: 'settled', state: 'closed', message: 'Already closed.' };
    case 'permission':
      // The server names what is missing (the app's permission or the token's
      // scope); the fixed sentence only points at the token (#5431).
      return {
        kind: 'locked',
        code,
        reason: err.fromServer ? err.message : PERMISSION_REASON,
      };
    case 'rate_limited':
      return {
        kind: 'locked',
        code,
        reason: rateLimitedReason(
          (err as Error & { resetsAt?: string }).resetsAt,
        ),
      };
    case 'forge_error':
      // The forge failed on its own side, so nothing is wrong with the
      // request: keep the action clickable, and let the line clear by itself.
      return { kind: 'failed', reason: err.message, transient: true };
    // The table answers for every code in the spec, but only `stacked` comes
    // back as the body of a refused action. The three below arrive elsewhere.
    case 'head_moved':
      // Merging again is the way out once the new commits are checked.
      return { kind: 'failed', reason: err.message };
    case 'forge_unreachable':
      // Only a row's blocked code on an allowed action. If one did arrive: the
      // forge can't be asked right now, so no lock, and the line clears by
      // itself.
      return { kind: 'failed', reason: err.message, transient: true };
    case 'not_rate_limited':
      // Only POST /queued-actions answers it, and the queue request shows the
      // message through its own error line. If one did arrive: the action can
      // be taken now, so no lock.
      return { kind: 'failed', reason: err.message };
    case 'not_open':
      // Only the skip result of a queued item whose pull request left the
      // board. If one did arrive: the row goes on the next snapshot, so a lock
      // would outlive what it guards. Show the sentence.
      return { kind: 'failed', reason: err.message };
    // `stacked` locks with the server's sentence (the default below). It waits
    // on its parent, and the next snapshot frees the lock (stale-locks.ts).
    // The forge's own sentence: as open to another click as an unknown one.
    case 'forge_refused':
    case 'unknown':
      return {
        kind: 'failed',
        reason: err.message,
        transient: isTransientFailure(err),
      };
    default:
      return { kind: 'locked', code, reason: err.message };
  }
}

const SETTLED_LABELS: Record<SettledState, string> = {
  merged: 'Merged',
  closed: 'Closed',
};

// The row's replacement for the action button once the pull request is
// found merged or closed. Plain text, not a button: there is nothing left
// to click, and it is gone on the next snapshot.
export function settledBadge(state: SettledState): HTMLElement {
  const badge = document.createElement('span');
  badge.className = 'row-settled';
  badge.dataset.state = state;
  // The merge glyph and the word both say Merged, so colour is not the only
  // cue (#4406). Closed stays plain, neutral text.
  if (state === 'merged') badge.append(mergeGlyphElement());
  badge.append(SETTLED_LABELS[state]);
  return badge;
}

// Shows a settled outcome: finishes the action's feedback entry with a
// polite toast, and clears the row's earlier failure lines, which described
// a state that no longer matters.
export function showSettled(
  store: FeedbackStore,
  actionKey: string,
  ref: ActionRef,
  outcome: Extract<ActionOutcome, { kind: 'settled' }>,
) {
  store.dropFailedFor(ref.key, actionKey);
  store.update(actionKey, {
    phase: 'done',
    inline: outcome.message,
    message: `${outcome.message} Nothing left to do.`,
    toast: true,
    announce: `${outcome.message} Nothing left to do.`,
  });
}
