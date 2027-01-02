// The requests a forge or a bot acts on later (#5182): the two bot rebases
// (#808) and Update branch (#982). The server owns them, and this follows
// each one from the press until a snapshot says it is over.
import { prKey } from '#lib/data/pull-key.js';
import type {
  ActionState,
  PullRequestItem,
  ServerBotRequest,
} from '#lib/data/wire.js';
import type { FeedbackStore } from '#lib/feedback.js';
import type { WaitKind } from '#lib/wait-chip.js';
import {
  DEPENDABOT_ACTION_LABELS,
  type DependabotAction,
} from '../../data/dependabot-action.js';
import {
  actionRef,
  botLineInfo,
  botRequestOf,
  queuedBotLabel,
  type SyncedRequest,
} from './row-state.js';

export function createServerRequests(page: {
  /** Each kind's row state, by the key its record is stored under. */
  states: {
    dependabot: Record<string, ActionState>;
    renovate: Record<string, ActionState>;
    updateBranch: Record<string, ActionState>;
  };
  feedback: FeedbackStore;
  /** The number of the last fetch started. */
  seq: () => number;
  /** The pull requests the board draws now. */
  shown: () => PullRequestItem[];
  /** Asks the forge or the bot again, for a toast's Retry. */
  retry: {
    dependabot: (item: PullRequestItem, action: DependabotAction) => unknown;
    renovate: (item: PullRequestItem) => unknown;
    updateBranch: (item: PullRequestItem) => unknown;
  };
  /** Whether the row is drawn in the pop-up, which lists the request. */
  inDialog: () => boolean;
  lockedButton: (label: string, reason: string) => HTMLElement;
}) {
  // Update branch and the Dependabot/Renovate rebases are requests the
  // forge or a bot acts on later, so the page can't confirm the result
  // until a refresh. The row says so inline, with a countdown to the
  // next poll that sits in an aria-hidden span (feedback-ui.ts) so a
  // screen reader isn't read a new number every second.

  // A bot request that is already made. The row draws nothing: its wait chip
  // is the one place that says so, and a disabled button would be a dead tab
  // stop. The pop-up's footer lists it locked, with the reason printed.
  function requestedActionCell(rebase: boolean): HTMLElement | null {
    if (!page.inDialog()) return null;
    return page.lockedButton(
      queuedBotLabel(rebase),
      'The bot has your request. No need to ask again.',
    );
  }

  function queuedRequestInfo(item: PullRequestItem) {
    return {
      prKey: prKey(item),
      // Until the server has answered 204 it has no record to show.
      posted: false,
      // The last fetch started before this click (#691): an answer to
      // it or to anything earlier can't show what the click did.
      seq: page.seq(),
    };
  }

  // The server has the request now (204, or 202 for Update branch): from
  // here a snapshot without a botRequest or updateRequest means it was
  // settled. A fetch that started before this moment can't have seen it,
  // so the bar moves up to now (#691).
  function confirmRequest(stateMap: Record<string, ActionState>, key: string) {
    const queued = stateMap[key]?.queued;
    if (!queued) return;
    queued.posted = true;
    queued.seq = page.seq();
  }

  // The kinds of request the server tracks and the page draws: the two
  // bot rebases (#808) and Update branch (#982). Each one's row state,
  // where its record sits on the pull request, and its own words.
  const requestKinds = [
    {
      stateMap: page.states.dependabot,
      fkeyOf: (key: string) => `dependabot:${key}`,
      requestOf: botRequestOf(
        'dependabot',
        (pk, request) => `${pk}:${request.action}`,
      ),
      finishedMessage: 'Dependabot rebase finished.',
      expiredMessage: (reason: string) => `Dependabot hasn't acted: ${reason}`,
      // A rebase with no thumbs-up after the wait may have been dropped;
      // one that was acknowledged but never pushed is a different story
      // (#1082).
      expiredReason: (request: ServerBotRequest) => {
        if (request.action !== 'rebase') return undefined;
        return request.acknowledgedAt
          ? "Dependabot acknowledged it but hasn't pushed a rebase."
          : 'No reply from Dependabot yet. The command may have been dropped or rate limited.';
      },
      askAgainLabel: (request: ServerBotRequest) =>
        request.action === 'rebase' && !request.acknowledgedAt
          ? 'Ask again'
          : undefined,
      pickedUpMessage: 'Dependabot picked up the rebase.',
      restoredFeedback: (pr: PullRequestItem, request: SyncedRequest) => {
        const server = request.request as ServerBotRequest;
        const action = server.action;
        return {
          label: DEPENDABOT_ACTION_LABELS[action],
          kind: (action === 'rebase'
            ? 'bot-rebase'
            : 'bot-recreate') as WaitKind,
          inline: queuedBotLabel(action === 'rebase'),
          message: `Dependabot ${action} requested.`,
          bot:
            action === 'rebase'
              ? botLineInfo('Dependabot', Boolean(server.acknowledgedAt))
              : undefined,
          retry: () => page.retry.dependabot(pr, action),
        };
      },
    },
    {
      stateMap: page.states.renovate,
      fkeyOf: (key: string) => `renovate:${key}`,
      requestOf: botRequestOf('renovate', (pk) => pk),
      finishedMessage: 'Renovate rebase finished.',
      expiredMessage: (reason: string) => `Renovate hasn't acted: ${reason}`,
      expiredReason: (_request: ServerBotRequest) => undefined,
      askAgainLabel: (_request: ServerBotRequest) => undefined,
      pickedUpMessage: 'Renovate picked up the rebase.',
      restoredFeedback: (pr: PullRequestItem, request: SyncedRequest) => ({
        label: 'Renovate: Rebase',
        kind: 'bot-rebase' as WaitKind,
        inline: 'Rebase requested',
        message: `Renovate ${(request.request as ServerBotRequest).action} requested.`,
        bot:
          (request.request as ServerBotRequest).action === 'rebase'
            ? botLineInfo('Renovate')
            : undefined,
        retry: () => page.retry.renovate(pr),
      }),
    },
    {
      stateMap: page.states.updateBranch,
      fkeyOf: (key: string) => `update-branch:${key}`,
      requestOf: (pr: PullRequestItem): SyncedRequest | undefined =>
        pr.updateRequest
          ? { key: prKey(pr), request: pr.updateRequest }
          : undefined,
      finishedMessage: 'Branch updated.',
      expiredMessage: (reason: string) =>
        `The branch update hasn't landed: ${reason}`,
      expiredReason: (_request: ServerBotRequest) => undefined,
      askAgainLabel: (_request: ServerBotRequest) => undefined,
      pickedUpMessage: '',
      restoredFeedback: (pr: PullRequestItem) => ({
        label: 'Update branch',
        kind: 'update-branch' as WaitKind,
        inline: 'Branch update requested',
        message: 'Branch update requested.',
        bot: undefined,
        retry: () => page.retry.updateBranch(pr),
      }),
    },
  ];

  type Kind = (typeof requestKinds)[number];
  type Tracked = { entry: ActionState; key: string; fkey: string; pk: string };

  // The server no longer has the request. Not there yet, or already
  // settled? Only a fetch that started after the server had it can tell.
  // A push from the live stream has no start to compare, so it counts.
  function canSeeItGone(
    entry: ActionState,
    startedSeq: number | undefined,
  ): boolean {
    const queued = entry.queued;
    if (!queued?.posted) return false;
    return startedSeq === undefined || startedSeq > queued.seq;
  }

  function expire(kind: Kind, t: Tracked, current: SyncedRequest['request']) {
    delete kind.stateMap[t.key];
    // Only a bot request has these; an update request has none.
    const bot = current as ServerBotRequest;
    const reason =
      kind.expiredReason(bot) ?? 'No change seen in the time allowed.';
    const message = kind.expiredMessage(reason);
    page.feedback.update(t.fkey, {
      phase: 'expired',
      inline: reason,
      message,
      toast: true,
      announce: message,
      canRetry: true,
      retryLabel: kind.askAgainLabel(bot),
      commentUrl: bot.commentUrl,
    });
  }

  // Dependabot thumbed up the command (#1082): say so, once.
  function newlyAcknowledged(
    current: SyncedRequest['request'],
    fkey: string,
  ): boolean {
    if (current.phase !== 'queued') return false;
    if (!(current as ServerBotRequest).acknowledgedAt) return false;
    return !page.feedback.entries().find((e) => e.actionKey === fkey)?.bot
      ?.acknowledged;
  }

  function follow(kind: Kind, t: Tracked, current: SyncedRequest['request']) {
    if (current.phase === 'expired') {
      expire(kind, t, current);
    } else if (newlyAcknowledged(current, t.fkey)) {
      page.feedback.update(t.fkey, {
        acknowledged: true,
        announce: 'Dependabot acknowledged your rebase.',
      });
    } else if (current.phase === 'rebasing' && t.entry.phase === 'queued') {
      t.entry.phase = 'rebasing';
      page.feedback.update(t.fkey, {
        phase: 'rebasing',
        message: kind.pickedUpMessage,
        announce: kind.pickedUpMessage,
      });
    }
  }

  // The row the server's record is on takes it in place, even while this
  // click holds the board: the record is no news to the user, so it must
  // not read as "1 update available".
  function differsFromShown(
    kind: Kind,
    pk: string,
    current: SyncedRequest['request'],
  ): boolean {
    const shown = page.shown().find((p) => prKey(p) === pk);
    const record = shown && kind.requestOf(shown)?.request;
    return JSON.stringify(record) !== JSON.stringify(current);
  }

  // One row state this page is waiting on. Returns its pull request's key
  // when the record on it changed.
  function settle(
    kind: Kind,
    key: string,
    byKey: Map<string, PullRequestItem>,
    startedSeq: number | undefined,
  ): string | undefined {
    const entry = kind.stateMap[key];
    const queued = entry.queued;
    if (!queued || (entry.phase !== 'queued' && entry.phase !== 'rebasing'))
      return;
    const fkey = kind.fkeyOf(key);
    const pr = byKey.get(queued.prKey);
    const found = pr && kind.requestOf(pr);
    if (found?.key !== key) {
      if (!canSeeItGone(entry, startedSeq)) return;
      finishRequest(kind.stateMap, key, fkey, kind.finishedMessage);
      return queued.prKey;
    }
    const changed = differsFromShown(kind, queued.prKey, found.request);
    follow(kind, { entry, key, fkey, pk: queued.prKey }, found.request);
    return changed ? queued.prKey : undefined;
  }

  // A request this page didn't click. Returns its pull request's key when
  // a row state was started for it.
  function adopt(kind: Kind, pr: PullRequestItem): string | undefined {
    const found = kind.requestOf(pr);
    if (!found || found.request.phase === 'expired') return;
    if (kind.stateMap[found.key]) return;
    const pk = prKey(pr);
    kind.stateMap[found.key] = {
      phase: found.request.phase,
      queued: { prKey: pk, posted: true, seq: 0 },
    };
    const fkey = kind.fkeyOf(found.key);
    page.feedback.start({
      actionKey: fkey,
      ref: actionRef(pr),
      phase: 'queued',
      startedAt: Date.parse(found.request.requestedAt) || undefined,
      ...kind.restoredFeedback(pr, found),
    });
    if (found.request.phase === 'rebasing')
      page.feedback.update(fkey, {
        phase: 'rebasing',
        message: kind.pickedUpMessage,
      });
    return pk;
  }

  // The server owns these requests (#808, #982): each is on the pull
  // request as botRequest or updateRequest, queued, rebasing (bots only)
  // or expired, and it is gone once the server has settled it. This only
  // draws that. A click shows queued at once; each snapshot then takes
  // over:
  //   - a record in phase rebasing moves the row to Rebasing…
  //   - phase expired ends it with an error toast and Retry
  //   - no record ends it as finished, unless the fetch can't have seen
  //     the request yet (it started before the server had it)
  //   - a record this page never clicked (a reload, another tab)
  //     starts the same row state, so a wait survives a reload.
  // Returns the pull requests whose request state changed.
  function syncServerRequests(
    prs: PullRequestItem[],
    startedSeq: number | undefined,
  ): Set<string> {
    const byKey = new Map(prs.map((p) => [prKey(p), p]));
    const settled = requestKinds.flatMap((kind) =>
      Object.keys(kind.stateMap).map((key) =>
        settle(kind, key, byKey, startedSeq),
      ),
    );
    const adopted = prs.flatMap((pr) =>
      requestKinds.map((kind) => adopt(kind, pr)),
    );
    return new Set(
      [...settled, ...adopted].filter((pk): pk is string => pk !== undefined),
    );
  }

  function finishRequest(
    stateMap: Record<string, ActionState>,
    key: string,
    fkey: string,
    message: string,
  ) {
    delete stateMap[key];
    page.feedback.update(fkey, {
      phase: 'done',
      message,
      toast: true,
      announce: message,
    });
  }

  return {
    queuedInfo: queuedRequestInfo,
    confirm: confirmRequest,
    requestedCell: requestedActionCell,
    sync: syncServerRequests,
  };
}
