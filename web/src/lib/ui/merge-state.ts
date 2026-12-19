// What MergeState.svelte draws for a pull request's merge state: a row's pill
// and the one in the details dialog's header. The facts are read once, as the
// caller draws, so what is on screen stays as drawn.

import { showBlockedChip } from '../filters.js';
import type { UpdateBranchOffer } from '../offers.js';

export type ConflictFacts = {
  confirmed?: boolean;
  files?: string[];
  // The unconfirmed pill's reason and the id Merge is described by (#3965).
  reason?: string;
  reasonId?: string;
  /** The Update branch the unconfirmed pill carries beside it (#7280). */
  update?: UpdateBranchOffer;
};

export type MergeFacts = {
  status: string;
  ci: string;
  conflict: ConflictFacts;
  /** The "earlier answer" words while the forge can't be asked, else empty. */
  earlier: string;
  /** The wait chip already says "Checking for conflicts" (#4663). */
  lineSaysChecking?: boolean;
  /** The status block already says "Merge conflict" (#4655). */
  blockSaysConflict?: boolean;
  /** The auto-merge stopped and needs a person (rowState's chip is Stopped,
   * #6482). Its reason is drawn as text and named by the switch. */
  stopped?: { reason: string; id: string; update?: UpdateBranchOffer };
  /** A confirmed conflict drawn as a chip, not a boxed note (#4655): the
   * server's words as hidden text. */
  conflictText?: { text: string; id: string };
  /** The branch is behind its base (rowState's chip is Behind, #4578). The
   * chip says the label; the longer words are visually hidden text. */
  behind?: {
    label: string;
    text: string;
    id: string;
    /** The Update branch the chip carries beside it (#7280). */
    update?: UpdateBranchOffer;
  };
};

export type MergeParts = {
  pill?: { status: string; label: string; earlier: string };
  /** Plain words beside the pill, or on their own. */
  where?: { text: string; id?: string };
  /** Words for a screen reader only, which the chip's explanation is. */
  hidden?: { text: string; id: string };
  /** An Update branch button drawn beside a Behind chip. */
  update?: UpdateBranchOffer;
};

const LABELS: Record<string, string> = {
  conflicting: 'Conflict',
  blocked: 'Blocked',
  checking: 'Checking for conflicts',
};

// "In a.txt, b.md and 2 more": where a refused merge or update said the
// conflict is. Nothing when the refusal named no file.
function conflictWhere(files: string[]): string {
  if (files.length === 0) return '';
  const shown = files.slice(0, 3).join(', ');
  const more = files.length - 3;
  return more > 0 ? `In ${shown} and ${more} more` : `In ${shown}`;
}

// Nothing for "mergeable" and "unknown": flagging every clean row would be
// noise. "blocked" is also silent while ci is "pending" (#418: the forge says
// blocked until required checks complete) or "failure" (#1561: the failing CI
// pill says why). A real conflict is true whatever ci says.
function stoppedParts(
  stopped: NonNullable<MergeFacts['stopped']>,
  update?: UpdateBranchOffer,
): MergeParts {
  return {
    pill: { status: 'stopped', label: 'Stopped', earlier: '' },
    where: { text: stopped.reason, id: stopped.id },
    // A stopped auto-merge on a branch that is behind still has its way out.
    ...(update ? { update } : {}),
  };
}

// Forgejo's flag stayed false and no refusal named a conflict (#3308). The
// server leaves it at that, so the pill says so and prints why: the reason
// is text, never behind a tap or a hover (#4531).
function unconfirmedParts(
  status: MergeFacts['status'],
  conflict: MergeFacts['conflict'],
): MergeParts | null {
  if (
    status !== 'conflicting' ||
    conflict.confirmed !== false ||
    !conflict.reason ||
    !conflict.reasonId
  )
    return null;
  return {
    pill: {
      status: 'unconfirmed',
      label: 'Conflict not confirmed',
      earlier: '',
    },
    where: { text: conflict.reason, id: conflict.reasonId },
    ...(conflict.update ? { update: conflict.update } : {}),
  };
}

function behindParts(
  behind: NonNullable<MergeFacts['behind']>,
  earlier: MergeFacts['earlier'],
): MergeParts {
  const parts: MergeParts = {
    pill: { status: 'behind', label: behind.label, earlier },
    hidden: { text: behind.text, id: behind.id },
  };
  if (behind.update) parts.update = behind.update;
  return parts;
}

function labelledParts(
  status: MergeFacts['status'],
  conflict: MergeFacts['conflict'],
  earlier: MergeFacts['earlier'],
  blockSaysConflict: boolean,
  conflictText?: MergeFacts['conflictText'],
): MergeParts | null {
  const label = LABELS[status];
  if (!label) return null;
  const text =
    status === 'conflicting' ? conflictWhere(conflict.files ?? []) : '';
  const where = text ? { text } : undefined;
  // The block says the conflict; only the files it adds stay (#4655).
  if (status === 'conflicting' && blockSaysConflict)
    return where ? { where } : null;
  const pill = { status, label, earlier };
  return conflictText ? { pill, where, hidden: conflictText } : { pill, where };
}

export function mergeParts({
  status,
  ci,
  conflict,
  earlier,
  lineSaysChecking = false,
  blockSaysConflict = false,
  stopped,
  behind,
  conflictText,
}: MergeFacts): MergeParts | null {
  // One chip at most: a conflict outranks Stopped, which outranks the rest
  // (#6482). The reason is text beside the chip, never behind a hover.
  if (stopped && status !== 'conflicting')
    return stoppedParts(stopped, stopped.update);
  if (behind && status !== 'conflicting') return behindParts(behind, earlier);
  if (status === 'blocked' && !showBlockedChip(status, ci)) return null;
  if (status === 'checking' && lineSaysChecking) return null;
  const unconfirmed = unconfirmedParts(status, conflict);
  if (unconfirmed) return unconfirmed;
  return labelledParts(
    status,
    conflict,
    earlier,
    blockSaysConflict,
    conflictText,
  );
}
