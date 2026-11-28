// What MergeState.svelte draws for a pull request's merge state: a row's pill
// and the one in the details dialog's header. The facts are read once, as the
// caller draws, so what is on screen stays as drawn.

import { showBlockedChip } from '../filters.js';

export type ConflictFacts = {
  confirmed?: boolean;
  files?: string[];
  // The unconfirmed pill's reason and the id Merge is described by (#3965).
  reason?: string;
  reasonId?: string;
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
};

export type MergeParts = {
  pill?: { status: string; label: string; earlier: string };
  /** Plain words beside the pill, or on their own. */
  where?: { text: string; id?: string };
};

const LABELS: Record<string, string> = {
  conflicting: 'Conflicting',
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
export function mergeParts({
  status,
  ci,
  conflict,
  earlier,
  lineSaysChecking = false,
  blockSaysConflict = false,
}: MergeFacts): MergeParts | null {
  if (status === 'blocked' && !showBlockedChip(status, ci)) return null;
  if (status === 'checking' && lineSaysChecking) return null;
  // Forgejo's flag stayed false and no refusal named a conflict (#3308). The
  // server leaves it at that, so the pill says so and prints why: the reason
  // is text, never behind a tap or a hover (#4531).
  if (
    status === 'conflicting' &&
    conflict.confirmed === false &&
    conflict.reason &&
    conflict.reasonId
  )
    return {
      pill: {
        status: 'unconfirmed',
        label: 'Conflict not confirmed',
        earlier: '',
      },
      where: { text: conflict.reason, id: conflict.reasonId },
    };
  const label = LABELS[status];
  if (!label) return null;
  const text =
    status === 'conflicting' ? conflictWhere(conflict.files ?? []) : '';
  const where = text ? { text } : undefined;
  // The block says the conflict; only the files it adds stay (#4655).
  if (status === 'conflicting' && blockSaysConflict)
    return where ? { where } : null;
  return { pill: { status, label, earlier }, where };
}
