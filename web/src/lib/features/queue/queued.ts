import { findAction } from '#lib/allowed-actions.js';
import type { PullRequestItem, QueuedActionItem } from '#lib/data/wire.js';
import { formatTime } from '#lib/time.svelte.js';

// While a forge's REST budget is spent its row is read-only (#755), and
// the one thing still worth offering is to do the safe, idempotent part
// later: Update branch, or a Dependabot or Renovate rebase. The server
// keeps the queue, re-reads the pull request at the reset and runs the
// action only if it still applies. Merge and Close are never offered
// here: running them unattended is the case to avoid.
export const QUEUE_LABELS: Record<QueuedActionItem['action'], string> = {
  update_branch: 'Update branch',
  dependabot_rebase: 'Dependabot rebase',
  renovate_rebase: 'Renovate rebase',
};

export const QUEUE_VERBS: Record<QueuedActionItem['action'], string> = {
  update_branch: 'update',
  dependabot_rebase: 'rebase',
  renovate_rebase: 'rebase',
};

// What can be queued on this row, if anything: a pull request that is behind,
// and an action the server offers, open or blocked only by the rate limit,
// which it still accepts queued (#6348).
export function queueableAction(
  item: PullRequestItem,
): QueuedActionItem['action'] | null {
  if (!item.behind) return null;
  for (const action of [
    'update_branch',
    'dependabot_rebase',
    'renovate_rebase',
  ] as const) {
    const offered = findAction(item, action);
    if (
      offered &&
      (!offered.blocked || offered.blocked.code === 'rate_limited')
    )
      return action;
  }
  return null;
}

export function queuedText(q: QueuedActionItem): string {
  switch (q.status) {
    case 'queued':
      return `${QUEUE_LABELS[q.action]} queued for ${formatTime(q.runAt)}`;
    case 'done':
      return `${QUEUE_LABELS[q.action]} done`;
    case 'skipped':
      return `${QUEUE_LABELS[q.action]} skipped: ${q.message ?? 'it no longer applied'}`;
    default:
      return `${QUEUE_LABELS[q.action]} failed: ${q.message ?? 'the forge refused it'}`;
  }
}

export function resetsInText(runAt: string): string {
  const minutes = Math.max(
    0,
    Math.ceil((Date.parse(runAt) - Date.now()) / 60_000),
  );
  return minutes === 0 ? 'Resetting now' : `Resets in ${minutes}m`;
}

// Words the countdown on every queued row again, once a second.
export function refreshResetTexts(root: {
  querySelectorAll: (selector: string) => Iterable<HTMLElement>;
}): void {
  for (const el of root.querySelectorAll('.queued-resets'))
    el.textContent = resetsInText(el.dataset.runAt ?? '');
}
