// What a row says about being behind the base branch, and when it stays
// quiet because something else already says it. Pure, so the rules are
// pinned without drawing a row.

export type BehindPillInput = {
  // The server's Out of date answer: behind with something left to merge.
  outOfDate: boolean;
  // A row in the list, not the details pop-up.
  onRow: boolean;
  conflictShown: boolean;
  // Merged or closed: its row keeps that badge alone.
  settled: boolean;
  // The row draws a live Update branch button. The server listing the action
  // isn't enough: a spent rate limit takes the button away (#6339).
  rowDrawsUpdateBranch: boolean;
  // A Dependabot or Renovate row. Its Update branch is an action beside the
  // bot's rebase, and the chip is an attribute, so the chip stays (#5430).
  botRow: boolean;
  // A bot rebase or Update branch was asked for and hasn't timed out.
  rebaseRequested: boolean;
  // An action waits for the rate-limit reset. Every one that can be queued
  // brings the branch up to date.
  queued: boolean;
  // The "Behind the base branch" block is drawn and says it in words.
  blockSaysBehind: boolean;
};

// The Out of date chip. On a row it stays out while the row already says it
// another way: an Update branch button it draws (a bot row keeps the chip
// beside it), a confirmed conflict's
// warning (#3770), or a requested rebase, whose wait chip says the fix is under way. The
// pop-up keeps it, except beside a confirmed conflict: the pill and the block
// already say it there (#4531). Wherever the behind block is drawn, row or
// pop-up, the block is the one statement and the chip goes (#4655).
export function showsBehindPill(input: BehindPillInput): boolean {
  if (!input.outOfDate) return false;
  if (input.conflictShown || input.blockSaysBehind) return false;
  if (!input.onRow) return true;
  return !(
    input.settled ||
    (input.rowDrawsUpdateBranch && !input.botRow) ||
    input.rebaseRequested ||
    input.queued
  );
}

// The "Behind the base branch" status block. A requested rebase on a row
// already does what it tells the reader to do. Every other status, and the
// pop-up, keeps its block.
export function showsBehindStatus(
  code: string | undefined,
  rebaseRequested: boolean,
  onRow: boolean,
): boolean {
  return !(onRow && code === 'behind' && rebaseRequested);
}

// A fix the row already asked for, so its own chip says it: a bot rebase or an
// Update branch.
export function fixRequested(
  rebaseRequested: boolean,
  updateRequested: boolean,
): boolean {
  return rebaseRequested || updateRequested;
}

// The locked Merge a behind row draws. Once Update branch is queued the wait
// clears by itself, so the row's chip is the one line and the locked button
// goes (#4532). The pop-up keeps it, and so does every block the person can
// act on.
export function dropsBehindMerge(
  code: string | undefined,
  updateRequested: boolean,
  onRow: boolean,
): boolean {
  return onRow && code === 'behind' && updateRequested;
}
