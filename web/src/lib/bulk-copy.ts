// The words the bulk actions (Rebase all, Update all, Rerun failed checks)
// show in their confirm dialogs and status lines (#5182). Plain strings in,
// plain strings out, so the page only places them.

import { pageSwitchLabel } from './auto-update';
import type { Schema } from './data/api.js';

export type BulkVerb = 'Rebase' | 'Update';

type Row = { repo: string; number: number };

export function bulkConfirmTitle(verb: BulkVerb, count: number): string {
  return `${verb} ${count} pull request${count === 1 ? '' : 's'}?`;
}

// A list line's text after its forge badge.
export function bulkItemText(item: Row & { title: string }): string {
  return ` ${item.repo} #${item.number} · ${item.title}`;
}

export function bulkRequestSummary(
  verb: BulkVerb,
  total: number,
  failed: number,
): string {
  return failed === 0
    ? `${verb} requested for ${total}.`
    : `${verb} requested for ${total - failed} of ${total}. ${failed} failed.`;
}

export function bulkRerunSummary(total: number, refused: number): string {
  return refused === 0
    ? `Rerun queued for ${total}.`
    : `Rerun queued for ${total - refused} of ${total}. ${refused} refused.`;
}

export function bulkRefusalLine(item: Row, answer: string): string {
  return `${item.repo} #${item.number}: ${answer}`;
}

// What a run says of the rows it never sent because their forge's rate limit
// was spent: how many, and how many of them were queued for the reset. Empty
// when nothing was held.
export function bulkHeldLine(held: number, queued: number): string {
  if (held === 0) return '';
  if (queued === held) return `${held} left for the rate limit reset, queued.`;
  const unsent = `${held} not sent: the forge can't be asked or its rate limit is spent.`;
  return queued === 0 ? unsent : `${unsent} ${queued} queued for its reset.`;
}

// What turning Auto-rebase all on found behind (#9370). `behind` is the
// page's own count, which tells "nothing to do" from "nothing it can ask".
export function turnedOnLine(
  found: Schema<'PageAutoUpdateOutcome'>,
  behind: number,
): string {
  const { asked, waiting, failed } = found;
  const parts = [
    asked &&
      `Asking ${asked} ${asked === 1 ? 'pull request' : 'pull requests'} to rebase.`,
    waiting && `${waiting} already asked and waiting.`,
    failed && `${failed} branch ${failed === 1 ? 'update' : 'updates'} failed.`,
  ].filter(Boolean);
  if (parts.length === 0)
    parts.push(
      behind > 0 ? 'None can be asked to rebase now.' : 'Nothing is behind.',
    );
  return `${pageSwitchLabel(true)} is on. ${parts.join(' ')}`;
}
