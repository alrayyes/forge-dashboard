import { findAction, primaryAction } from '#lib/allowed-actions.js';
import { autoUpdateBadge } from '#lib/auto-update.js';
import { domSafeId, prKey } from '#lib/data/pull-key.js';
import type { PullRequestItem } from '#lib/data/wire.js';
import { effectiveCi } from '#lib/effective-ci.js';
import * as Filters from '#lib/filters.js';
import { scheduledOnCopy } from '#lib/forge-copy.js';
import { rowState } from '#lib/row-state.js';
import { elapsedShort, oldDate } from '#lib/time.svelte.js';
import type { AttrChipModel } from '#lib/ui/attr-chip-model.js';

// The primary action the row draws its one button for. Rerun failed counts as
// none here, so a bot's waiting or locked rebase keeps its place over it
// (rerunOnRow).
export function rowPrimaryAction(pr: PullRequestItem): string | undefined {
  const action = primaryAction(pr)?.action;
  return action === 'rerun_checks' ? undefined : action;
}

// Whether Rerun failed is the row's button: the server's primary (#5886),
// unless a bot's rebase is waiting to be cancelled or is locked, which the row
// has to keep saying.
export function rerunOnRow(pr: Parameters<typeof primaryAction>[0]): boolean {
  if (primaryAction(pr)?.action !== 'rerun_checks') return false;
  if (findAction(pr, 'cancel_renovate_rebase')) return false;
  return !findAction(pr, 'dependabot_rebase')?.blocked;
}

// How old a row is, in the page's own words: an age, then its date (#9044).
export function relativeTime(iso: string): string {
  // Dropping this file's use of filters.ts regroups the build's chunks and puts
  // the changelog page over its first-load budget.
  if (Filters.minutesAgo(iso) < 1) return 'just now';
  const since = elapsedShort(iso);
  return oldDate(iso) ?? `${since} ago`;
}

// A pager's values before its board's first render sets them.
export const onePage = { page: 1, pages: 1, onpage: () => {} };

export const CI_LABELS: Record<string, string> = {
  success: 'Passed',
  failure: 'Failed',
  pending: 'Running',
  cancelled: 'Cancelled',
  none: 'No checks',
};

// The CI slot (#1563) holds a state (running) and the outcomes it leads to
// (failed, passed): one pill in one fixed-size slot, a glyph and a word,
// so a run turns into its result without the row moving. The glyphs are
// the pipeline panel's own (#1473). A run held for approval is not
// running, so it gets the pause glyph the pipeline panel uses for it.
export const SEGMENTED_CI = new Set(['pending', 'failure', 'success']);

export const CI_SLOT_GLYPHS: Record<string, string> = {
  pending: 'running',
  failure: 'failure',
  success: 'success',
  cancelled: 'cancelled',
};

// The forge's flag stayed false and no refusal named a conflict (#3308).
// The pill says it, with its reason; Merge is described by that reason
// instead of the row's status block saying the same words again (#3965).
export function unconfirmedConflict(item: PullRequestItem): boolean {
  return rowState(item).conflict === 'unconfirmed';
}

export function earlierWhyId(item: PullRequestItem): string {
  return `earlier-why-${domSafeId(prKey(item))}`;
}

// A conflict a person has to fix by hand: the forge says conflicting and,
// on Forgejo, a refusal named it (or the flag was never in doubt). The
// same test as the server's conflictKnown. The row then shows the warning
// and no control it contradicts (#3770).
export function conflictShown(item: PullRequestItem): boolean {
  return rowState(item).conflict === 'confirmed';
}

// A confirmed conflict's chip says "Conflict"; the server's words on what it
// is and what to do stay on the page as hidden text, which a locked Merge
// button is described by (#4655).
export function conflictChipText(
  item: PullRequestItem,
  id: string,
): { text: string; id: string } | undefined {
  const status = item.status;
  if (!conflictShown(item) || status?.code !== 'conflict') return undefined;
  const words = [status.message, status.next].filter(Boolean);
  return { text: words.join('. ').replace(/\.\.$/, '.'), id };
}

// The server lists Update branch and it is open to press.
export function liveUpdateBranch(item: PullRequestItem): boolean {
  const update = findAction(item, 'update_branch');
  return !!update && !update.blocked;
}

// Who holds a Forgejo auto-merge, in the chip's note. An unnamed holder
// gets no note at all (#1596).
export function holderNote(pr: PullRequestItem): string | undefined {
  if (pr.autoMergeHeldBy === 'dashboard') return 'Managed by Forge Dashboard';
  if (pr.autoMergeHeldBy === 'forge') return scheduledOnCopy(pr.forge).note;
  return undefined;
}

// Marks a pull request whose automatic update is its own choice, not the
// repo's. Words as well as a glyph, so it reads without colour.
export function autoUpdateChip(pr: PullRequestItem): AttrChipModel | null {
  const label = autoUpdateBadge(pr.autoUpdate);
  return label ? { name: 'auto-update', icon: 'auto-update', label } : null;
}

// The row's second slot is Auto-update's only when nothing follows it: a
// Merge, Close, rebase, Update branch or built action takes that slot, and a
// confirmed conflict's Resolve link stands alone (#5886).
export function autoUpdateHasRoom(bar: {
  autoMerge: unknown;
  conflictAlone: boolean;
  following: readonly unknown[];
}): boolean {
  return (
    !!bar.autoMerge &&
    !bar.conflictAlone &&
    bar.following.every((x) => x === null || x === undefined || x === false)
  );
}

// A running row whose Merge is live (the forge allows merging while checks
// run) has no Auto-merge in the left slot, so Auto-update takes it and Merge
// keeps the right-hand one (#7714). Where Auto-merge is there too, three
// controls do not fit the 216px column, and Auto-update stays in the dialog.
// The same goes for a row with open review threads, whose marker keeps saying
// the choice. That was for room, while the "N open" pill sat in this cell; it
// is in the title cell now (#8473) and the rule has not been revisited.
export function autoUpdateBesideMerge(bar: {
  autoMerge: unknown;
  /** The row's Merge, when it is the live solid button. */
  merge: unknown;
  running: boolean;
  /** Open review threads: the "N open" pill is too wide for the 232px cell. */
  openThreads?: boolean;
  conflictAlone: boolean;
  /** Every other control the bar draws after the switch. */
  following: readonly unknown[];
}): boolean {
  return (
    bar.running &&
    !bar.openThreads &&
    !bar.autoMerge &&
    !!bar.merge &&
    !bar.conflictAlone &&
    bar.following.every((x) => x === null || x === undefined || x === false)
  );
}

// The row's Auto-update switch says the choice, so the chip is dropped where
// the switch is drawn and kept where it is not (#5886).
export function withoutAutoUpdateChip(
  chips: AttrChipModel[],
  switchDrawn: boolean,
): AttrChipModel[] {
  return switchDrawn ? chips.filter((c) => c.name !== 'auto-update') : chips;
}

export function stoppedCiReason(pr: PullRequestItem): string | null {
  if (pr.autoMerge?.state !== 'stopped') return null;
  const blocked = findAction(pr, 'merge')?.blocked;
  return blocked?.code === 'checks_failing' ? blocked.message : null;
}

// The server's wait on CI, as the snapshot saw it. A pull request still
// checking for conflicts shares the code but is no wait on CI.
export function snapshotWaitsOnCi(pr: PullRequestItem): boolean {
  return pr.status?.code === 'checks_pending' && pr.mergeStatus !== 'checking';
}

// The snapshot says the wait is on CI but the pill (`ciDone`) has moved on.
// The words follow the pill, so a row never says Passed beside "Waiting for CI".
export function ciWaitIsStale(pr: PullRequestItem, ciDone: boolean): boolean {
  return snapshotWaitsOnCi(pr) && ciDone;
}

// The same for an armed auto-merge, which carries its own code: the row's
// status may be another wait (a draft) while the auto-merge still says CI.
// Only a snapshot that read CI as pending can go stale: a run that ended
// already (a cancelled one) is what the chip names.
export function autoMergeCiWaitIsStale(
  pr: PullRequestItem,
  ciDone: boolean,
): boolean {
  return (
    pr.autoMerge?.code === 'checks_pending' &&
    // What the snapshot said, with no live jobs over it.
    effectiveCi(pr, null).status === 'pending' &&
    ciDone
  );
}

// An armed auto-merge waiting on CI is said by the row's toggle and pill, so
// the row's status line stays quiet. The pop-up has neither (#5886).
export function armedSaysCiWait(
  pr: PullRequestItem,
  { ciDone, settled }: { ciDone: boolean; settled: boolean },
): boolean {
  return (
    pr.autoMerge?.state === 'waiting' &&
    pr.autoMerge.code === 'checks_pending' &&
    !settled &&
    !autoMergeCiWaitIsStale(pr, ciDone)
  );
}

// The only wait on a row is the forge's own, which passes by itself: a status
// it hasn't reported, CI running, or the forge checking for conflicts (#4528,
// #4666). `ciDone` is the pill's say, so a wait it has moved past is none.
// The page adds the clock that turns an unknown status into a late one.
export function mergeWaitKind(
  pr: PullRequestItem,
  ciDone: boolean,
): 'status-unknown' | 'conflict-check' | 'ci' | null {
  return rowState(pr, { ciDone }).wait;
}

// A Merge that is confirming or running holds its place on the row.
function mergePhaseIsBusy(phase: string | undefined): boolean {
  return phase === 'confirming' || phase === 'merging';
}

// The two reads of a row's merge phase, over the board's per-pull-request
// merge state. They look the state up on each call, so a lock earned after
// the readers were made still shows.
export function mergePhaseReaders(
  states: Record<string, { phase?: string } | undefined>,
) {
  return {
    mergeBusy: (pr: PullRequestItem): boolean =>
      mergePhaseIsBusy(states[prKey(pr)]?.phase),
    isSettled: (pr: PullRequestItem): boolean =>
      mergePhaseIsSettled(states[prKey(pr)]?.phase),
  };
}

// The conflict's warning stands in for the row's button: the primary is
// Merge, Update branch or none. A Close, a pending rebase's cancel and a
// Merge already confirming or running (`mergeBusy`) keep their place
// (#3770).
export function conflictWarnsAlone(
  item: PullRequestItem,
  mergeBusy: boolean,
): boolean {
  if (!conflictShown(item)) return false;
  if (mergeBusy) return false;
  if (findAction(item, 'cancel_renovate_rebase')) return false;
  const primary = primaryAction(item)?.action;
  return (
    primary === undefined || primary === 'merge' || primary === 'update_branch'
  );
}

// The Resolve link takes the right-hand slot where the conflict's warning
// stands alone (#5886). A bot's conflict stays warning only until the owner
// decides otherwise, so a pull request that lists a bot's rebase has none.
export function resolveOnForge(
  item: PullRequestItem,
  mergeBusy: boolean,
): boolean {
  if (!conflictWarnsAlone(item, mergeBusy)) return false;
  return !(
    findAction(item, 'dependabot_rebase') || findAction(item, 'renovate_rebase')
  );
}

// A refused auto-merge is told by the Stopped chip, and the forge's own page
// is where its cause is fixed: the row's one solid is a link out (#5886).
// An empty pull request is Stopped too, but its Close is the way out. A
// primary the row draws is its one solid, so Open yields to it (#7727). So it
// does to a Rerun failed, but only one the row draws: an armed or rate limited
// row has none, and keeps Open.
export function openOnForge(
  item: PullRequestItem,
  mergeBusy: boolean,
  rerunDrawn = false,
): boolean {
  if (mergeBusy || item.empty) return false;
  if (rowState(item).chip !== 'stopped') return false;
  return rowPrimaryAction(item) === undefined && !rerunDrawn;
}

// The links a row draws out to the forge's own page: Resolve for a conflict
// on a row that is not armed, Open for a stopped auto-merge (#5886). A row
// found settled draws neither.
export function linkOutOf(
  item: PullRequestItem,
  settled: boolean,
  armed: boolean,
  busy: boolean,
  rerunDrawn = false,
): { resolve: boolean; open: boolean } {
  return {
    resolve: !settled && !armed && resolveOnForge(item, busy),
    open: !settled && openOnForge(item, busy, rerunDrawn),
  };
}

// A behind pull request the server lists Update branch for, with no
// conflict to fix first and no Merge in flight.
export function updateBranchUsable(
  pr: PullRequestItem,
  mergeBusy: boolean,
): boolean {
  if (!pr.behind || !findAction(pr, 'update_branch')) return false;
  return !conflictShown(pr) && !mergeBusy;
}

// Update branch drawn beside a primary that is something else (#3691).
export function updateBranchBesidePrimary(
  pr: PullRequestItem,
  mergeBusy: boolean,
): boolean {
  if (primaryAction(pr)?.action === 'update_branch') return false;
  return updateBranchUsable(pr, mergeBusy);
}

// A row has at most two controls (#5886), so Update branch takes a place on it
// only while the others leave one free (#8472). The pop-up's footer offers it
// either way.
export function updateBranchFits(others: readonly unknown[]): boolean {
  return others.filter(Boolean).length < 2;
}

// A merged or closed row is settled: it keeps its badge and offers nothing.
function mergePhaseIsSettled(phase: string | undefined): boolean {
  return phase === 'merged' || phase === 'closed';
}

// A behind bot pull request whose primary is Merge keeps its rebase in the
// row beside it. A settled row keeps its badge alone, and a Merge armed for
// confirmation or running leaves no second button to click beside it. After
// a refusal the rebase stays: it is the likely cure.
export function rebaseBesideMergeWanted(
  pr: PullRequestItem,
  { mergeBusy, settled }: { mergeBusy: boolean; settled: boolean },
): boolean {
  if (!pr.behind || primaryAction(pr)?.action !== 'merge') return false;
  return !mergeBusy && !settled;
}
