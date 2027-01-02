// What a pull request's row waits on: whether the pill has moved past a wait
// on CI, what a locked Merge is waiting for, and the clock that turns an
// unknown merge status into a late one. Moved out of the dashboard (#6994).
import { findAction } from '#lib/data/allowed-actions.js';
import type { LockInfo } from '#lib/data/lock-info.js';
import { prKey } from '#lib/data/pull-key.js';
import type { PullRequestItem } from '#lib/data/wire.js';
import { type MergeWait, STILL_WAITING_MS } from '#lib/wait-chip.js';
import {
  armedSaysCiWait,
  autoMergeCiWaitIsStale,
  ciWaitIsStale,
  mergeWaitKind,
  stoppedCiReason,
} from './row-values.js';

export type RowWaitsPage = {
  ciModel: (pr: PullRequestItem) => { status: string; awaiting: boolean };
  isSettled: (pr: PullRequestItem) => boolean;
  // '' on a row, the dialog's scope while its header is built.
  idScope: () => string;
  mergePhase: (pr: PullRequestItem) => string | undefined;
  proactiveActionLockReason: (pr: PullRequestItem) => LockInfo | null;
  // Merge is out of sight for a spent rate limit.
  hiddenByRateLimit: (lock: LockInfo | null) => boolean;
  // A wait has run long: draw what shows it again.
  redraw: () => void;
  clock?: {
    now: () => number;
    set: (run: () => void, ms: number) => number;
    clear: (id: number) => void;
  };
};

const BROWSER_CLOCK: NonNullable<RowWaitsPage['clock']> = {
  now: () => Date.now(),
  set: (run, ms) => window.setTimeout(run, ms),
  clear: (id) => window.clearTimeout(id),
};

export function createRowWaits(page: RowWaitsPage) {
  const clock = page.clock ?? BROWSER_CLOCK;
  // When this page first saw each pull request's merge status unknown, so a
  // forge that keeps saying so changes the chip after STILL_WAITING_MS.
  const unknownSince = new Map<string, number>();
  let timer: number | undefined;
  let destroyed = false;

  // A row nothing has changed on isn't redrawn by a snapshot, so a wait
  // redraws the list itself when it runs long (#5062). One timer serves
  // every wait: it is set for the earliest one still to run long, and a
  // wait that starts later can only run long after that.
  function scheduleLateRedraw(after = clock.now()) {
    if (destroyed || timer !== undefined) return;
    const next = Math.min(
      ...[...unknownSince.values()]
        .map((since) => since + STILL_WAITING_MS)
        .filter((late) => late > after),
    );
    if (next === Infinity) return;
    timer = clock.set(
      () => {
        timer = undefined;
        const now = clock.now();
        // The wait this timer was set for may have ended since.
        const ranLong = [...unknownSince.values()].some((since) => {
          const late = since + STILL_WAITING_MS;
          return late >= next && late <= now;
        });
        if (ranLong) page.redraw();
        scheduleLateRedraw(now);
      },
      next - clock.now() + 100,
    );
  }

  function statusUnknownWait(pr: PullRequestItem): MergeWait {
    const key = prKey(pr);
    let since = unknownSince.get(key);
    if (since === undefined) {
      since = clock.now();
      unknownSince.set(key, since);
      scheduleLateRedraw();
    }
    return clock.now() - since >= STILL_WAITING_MS
      ? 'status-unknown-late'
      : 'status-unknown';
  }

  // The pill, which reads the live jobs, says the checks are over.
  function ciPillIsDone(pr: PullRequestItem): boolean {
    const { status, awaiting } = page.ciModel(pr);
    return status !== 'pending' && !awaiting;
  }

  const rateLimited = (pr: PullRequestItem) =>
    (page.mergePhase(pr) ?? 'idle') === 'idle' &&
    page.hiddenByRateLimit(page.proactiveActionLockReason(pr));

  // The only wait on this row is the forge's own, which passes by itself:
  // CI running, or Forgejo checking for conflicts. Nothing is for a person
  // to do, so Merge's slot says so in a line of text and holds no locked
  // button (#4528). A pill that has moved on keeps the locked Merge and its
  // pointer to the forge.
  function mergeWaitOf(pr: PullRequestItem): MergeWait | null {
    // A status the forge hasn't reported is the same wait (#4666). Once it
    // has run over two minutes the chip says Still waiting instead.
    const kind = mergeWaitKind(pr, ciPillIsDone(pr));
    if (kind === 'status-unknown') return statusUnknownWait(pr);
    unknownSince.delete(prKey(pr));
    return kind;
  }

  return {
    mergeWaitOf,
    ciWaitIsStale: (pr: PullRequestItem) => ciWaitIsStale(pr, ciPillIsDone(pr)),
    autoMergeCiWaitIsStale: (pr: PullRequestItem) =>
      autoMergeCiWaitIsStale(pr, ciPillIsDone(pr)),
    armedSaysCiWait: (pr: PullRequestItem) =>
      armedSaysCiWait(pr, {
        ciDone: ciPillIsDone(pr),
        settled: page.isSettled(pr),
      }),

    // A failing-CI row whose auto-merge stopped draws no Merge button of its
    // own: the Failed pill and the status block say why (#4944).
    stoppedBlockedReason: (pr: PullRequestItem): string | null =>
      page.idScope() === '' ? stoppedCiReason(pr) : null,

    // What an unarmed row waits on. The CI pill says a wait on CI, the others
    // get a chip. null in the dialog and on an armed wait (#4663, #5886).
    rowWaitOf(pr: PullRequestItem): MergeWait | null {
      if (page.idScope() !== '' || page.isSettled(pr)) return null;
      if (pr.autoMerge?.state === 'waiting') return null;
      if (!findAction(pr, 'merge')?.blocked) return null;
      if (rateLimited(pr)) return null;
      if (ciWaitIsStale(pr, ciPillIsDone(pr))) return 'refresh';
      return mergeWaitOf(pr);
    },

    // The wait chip says "Checking for conflicts", so the pill that says
    // it stays out: one place says it (#4531, #4663). Not while
    // Merge is hidden for a spent rate limit, when nothing else would.
    checkingLineShown(pr: PullRequestItem): boolean {
      if (mergeWaitOf(pr) !== 'conflict-check') return false;
      return !page.isSettled(pr) && !rateLimited(pr);
    },

    // A pull request that left the snapshot starts its wait afresh if it
    // comes back unknown (#4843).
    keepOnly(present: ReadonlySet<string>) {
      for (const key of unknownSince.keys())
        if (!present.has(key)) unknownSince.delete(key);
    },

    destroy() {
      destroyed = true;
      if (timer !== undefined) clock.clear(timer);
      timer = undefined;
    },
  };
}
