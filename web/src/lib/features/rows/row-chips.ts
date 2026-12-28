// What a pull request's row and its dialog header say about it: the CI pill's
// model, the merge-state facts, the attribute chips and the status block. The
// page owns the facts (the live jobs, the forge's health, which actions are
// open) and hands them in; what this decides is which pill or chip, and with
// which words.
import { findAction } from '#lib/allowed-actions.js';
import { behindChipFacts, showsBehindStatus } from '#lib/behind-signals.js';
import { checkSegments } from '#lib/check-counts.js';
import { domSafeId, prKey } from '#lib/data/pull-key.js';
import type { PullRequestItem } from '#lib/data/wire.js';
import {
  EARLIER_DATA_LABEL,
  EARLIER_ROW_WHY,
  isEarlierData,
  isEarlierRow,
  isSaidAbove,
} from '#lib/earlier-data.js';
import {
  type EffectiveCi,
  effectiveCi,
  liveRunHoldsMerge,
  standingFold,
} from '#lib/effective-ci.js';
import type { ForgeHealthEntry } from '#lib/forge-lock.js';
import { isQuietRestart, type StartingHealth } from '#lib/forge-starting.js';
import { forgeLabelOf } from '#lib/forges.js';
import { mergeHelpLink } from '#lib/help/merge-help-link.js';
import type { LinkedPullRequest, PillCi } from '#lib/linked-pull-requests.js';
import type { LockInfo } from '#lib/lock-info.js';
import { droppedReason } from '#lib/merge-queue.js';
import type { PullRequestFold } from '#lib/pr-fold.js';
import {
  type RowClaim,
  rowClaim,
  UNCONFIRMED_CONFLICT_WHY,
} from '#lib/row-claim.js';
import { type RowNotice, rowNotice, stopNotice } from '#lib/row-notice.js';
import { isDropped, rowState } from '#lib/row-state.js';
import type { AttrChipModel } from '#lib/ui/attr-chip-model.js';
import { ciPillModel, isRechecking } from '#lib/ui/ci-pill-model.js';
import type { ConflictFacts, MergeFacts } from '#lib/ui/merge-state.js';
import { autoMergeWording, type MergeWait } from '#lib/wait-chip.js';
import {
  autoUpdateChip,
  CI_LABELS,
  CI_SLOT_GLYPHS,
  conflictChipText,
  earlierWhyId,
  holderNote,
  liveUpdateBranch,
  SEGMENTED_CI,
  snapshotWaitsOnCi,
  unconfirmedConflict,
} from './row-values.js';

export type RowChipsPage = {
  // The open dialog's jobs, folded, stand in for the snapshot's pill.
  pipelineLive: () => { key: string; fold: PullRequestFold } | null;
  // The jobs of a row the page watches.
  rowFolds: () => Map<string, PullRequestFold>;
  // '' on a row, the dialog's scope while its header is built.
  idScope: () => string;
  stateClaim: (item: { forge: string }) => RowClaim;
  openPipelineDialog: (item: PullRequestItem, opener?: HTMLElement) => void;
  proactiveActionLockReason: (item: PullRequestItem) => LockInfo | null;
  isSettled: (item: PullRequestItem) => boolean;
  fixRequested: (item: PullRequestItem) => boolean;
  // An Update branch is under way, so the checks on the row belong to the
  // head it replaces.
  updateRequested: (item: PullRequestItem) => boolean;
  queuedLive: (queued: PullRequestItem['queued']) => unknown;
  checkingLineShown: (item: PullRequestItem) => boolean;
  // Each forge's health, for the earlier-data marker.
  forges: () => readonly (ForgeHealthEntry & StartingHealth)[];
  ciWaitIsStale: (item: PullRequestItem) => boolean;
  armedSaysCiWait: (item: PullRequestItem) => boolean;
  mergeWaitOf: (item: PullRequestItem) => MergeWait | null;
  statusAreaId: (item: PullRequestItem) => string;
};

export function createRowChips(page: RowChipsPage) {
  // The jobs the pill reads: the open dialog's list wins for its row, then a
  // row the page watches, unless the snapshot has passed since they were
  // read. Null leaves the server's pill.
  function liveFold(item: PullRequestItem): PullRequestFold | null {
    const open = page.pipelineLive();
    return standingFold(
      item,
      open?.key === prKey(item) ? open.fold : null,
      page.rowFolds().get(prKey(item)),
    );
  }

  function countsShown(status: string): boolean {
    return (
      SEGMENTED_CI.has(status) || status === 'cancelled' || status === 'unknown'
    );
  }

  // A reset pill says nothing of the old checks, so they are all zero.
  function countsFor(read: EffectiveCi, reset: boolean) {
    if (reset) return { passed: 0, running: 0, waiting: 0, failed: 0 };
    return read.counts;
  }

  // Which pipeline the pill speaks of: the watched jobs, else the snapshot's.
  // A branch update starts it over: nothing of the old head's result, and no
  // count until the new head's checks are read.
  function ciRead(item: PullRequestItem, live: PullRequestFold | null) {
    const read = effectiveCi(item, live);
    const reset = read.status !== 'none' && page.updateRequested(item);

    return {
      read,
      reset,
      status: reset ? 'pending' : read.status,
      awaiting: read.awaiting && !reset,
    };
  }

  // The word and the counts a pipeline says, shared by the pull request row
  // and the pill on an issue row, so the two never word it differently. A
  // pipeline that ran says how far it got (#2004, #2074), running, passed or
  // failed alike; the model draws nothing without the server's counts, which
  // leaves the plain pill.
  // `live` is the fold to read; the pipeline dialog's header hands over the one
  // of the jobs it lists, so it says what the row says.
  function ciModel(
    item: PullRequestItem,
    live: PullRequestFold | null = liveFold(item),
  ) {
    // The open dialog's jobs, folded, stand in for the snapshot's pill: the
    // row reads what the dialog lists. Null leaves the server's pill.
    // A row the page watches reads its own jobs the same way; the open
    // dialog's list wins for its row.
    const { read, reset, status, awaiting } = ciRead(item, live);
    const model = ciPillModel({
      cls: status,
      glyph: awaiting ? 'awaiting_approval' : (CI_SLOT_GLYPHS[status] ?? ''),
      word: awaiting
        ? 'Waiting for workflow approval'
        : CI_LABELS[status] || status,
      awaiting,
      // The dialog's own list is read in full, so only the snapshot's pill
      // can be counting.
      incomplete: reset || (!live && item.checksIncomplete === true),
      // Kept on the dialog's own list too: that row is still being re-read.
      rechecking: isRechecking(item),
      counts: countsShown(status) ? countsFor(read, reset) : undefined,
      // Before a read of the jobs, only the server knows the pipeline is
      // queued and nothing has run.
      reportsQueued: read.reportsQueued,
    });
    const holdsMerge = liveRunHoldsMerge(item, live);
    return { status, awaiting, model, holdsMerge };
  }

  // What a pull request's CI pill is drawn from, on a row and in the dialog's
  // header. No CI, no pipeline to open: a plain badge (#1139). The button has
  // a stable id: openPipelineDialog's "close" handler refocuses it by this
  // id once a later render has drawn the row again.
  function ciPillProps(
    item: PullRequestItem,
    interactive = true,
    onRow = false,
  ) {
    const { status, model } = ciModel(item);
    const open = status !== 'none' && interactive;
    return {
      // What a reader of "is it running" asks, the same read as the pill (#7714).
      status,
      model,
      earlier: earlierWords(item, onRow),
      id: `${page.idScope()}pipeline-trigger-${domSafeId(prKey(item))}`,
      onopen: open
        ? (opener?: HTMLElement) => page.openPipelineDialog(item, opener)
        : undefined,
    };
  }

  function conflictReasonId(item: PullRequestItem): string {
    return `${page.idScope()}conflict-reason-${domSafeId(prKey(item))}`;
  }

  // The id of the printed words that say why a conflict locks a button: the
  // unconfirmed pill's reason, or the status block's. Undefined when the
  // locked button has to print its own.
  function conflictReasonOf(item: PullRequestItem): string | undefined {
    if (item.status?.code !== 'conflict') return undefined;
    return unconfirmedConflict(item) && !item.conflictNotice
      ? conflictReasonId(item)
      : page.statusAreaId(item);
  }

  function conflictFacts(item: PullRequestItem): ConflictFacts {
    const facts: ConflictFacts = {
      confirmed: item.conflictConfirmed,
      files: item.conflictFiles,
    };
    if (unconfirmedConflict(item)) {
      facts.boxed = !!item.conflictNotice;
      facts.reasonId = conflictReasonId(item);
      facts.reason =
        page.idScope() === '' && isEarlierData(item.status)
          ? UNCONFIRMED_CONFLICT_WHY
          : rowClaim({
              kind: 'conflict',
              lock: page.proactiveActionLockReason(item),
              answered: false,
              updateOffered: liveUpdateBranch(item),
            }).reason;
    }
    return facts;
  }

  // What the merge state is drawn from, on a row and in the dialog's header.
  // The claim is read here, once, so a drawn pill never follows the board.
  function mergeFacts(item: PullRequestItem, onRow: boolean): MergeFacts {
    return {
      status: item.mergeStatus,
      // Beside the pill, so it reads what the pill reads.
      ci: ciRead(item, liveFold(item)).status,
      conflict: conflictFacts(item),
      earlier: earlierWords(item, onRow),
      lineSaysChecking: page.checkingLineShown(item),
      // The dialog's header draws the row's Stopped chip too (#6482).
      stopped:
        onRow || !page.isSettled(item) ? boxedStop(item, onRow) : undefined,
      behind: behindFacts(item),
      conflictText: onRow
        ? conflictChipText(item, page.statusAreaId(item))
        : undefined,
    };
  }

  // The hidden "Behind <base>" words. They keep the old note's id (#4578).
  const behindFacts = (item: PullRequestItem): MergeFacts['behind'] =>
    behindChipFacts(
      item,
      {
        settled: page.isSettled(item),
        rebaseRequested: page.fixRequested(item),
        queued: !!page.queuedLive(item.queued),
      },
      page.statusAreaId(item),
    );

  // A refused merge, a drop from the merge queue or an empty pull request: the
  // chip and its reason as text (#6482). rowState decides, so a conflict is
  // never Stopped too.
  function stoppedFacts(item: PullRequestItem): MergeFacts['stopped'] {
    if (rowState(item).chip !== 'stopped') return undefined;
    const reason = stoppedWords(item);
    if (reason === undefined) return undefined;
    const id = `${page.idScope()}stopped-reason-${domSafeId(prKey(item))}`;
    return { reason, id };
  }

  // The stop as the merge state draws it: without its words where the box has
  // them.
  function boxedStop(
    item: PullRequestItem,
    onRow: boolean,
  ): MergeFacts['stopped'] {
    const stopped = stoppedFacts(item);
    const notice = stopNotice(item);
    if (!stopped || !notice) return stopped;
    return { ...stopped, boxed: { onRow, error: notice.level === 'error' } };
  }

  // The drop is the newer news, so it is said over an armed auto-merge's own.
  function stoppedWords(item: PullRequestItem): string | undefined {
    if (item.mergeQueuePlace && isDropped(item))
      return droppedReason(item.mergeQueuePlace, forgeLabelOf(item.forge));
    if (!item.autoMerge) return undefined;
    return autoMergeWording(item.autoMerge.message, item.forge);
  }

  // The earlier-answer words for a pill: a row says it briefly, since the
  // marker and the notice above the list say why; a dialog keeps the whole
  // sentence (#5169).
  function earlierWords(item: { forge: string }, onRow: boolean): string {
    const claim = page.stateClaim(item);
    return onRow ? claim.brief : claim.earlier;
  }

  // An attribute chip with the earlier-answer words claimed() puts on pills.
  function claimedChip(
    name: 'auto-merge',
    label: string,
    item: { forge: string },
    onRow = false,
  ): AttrChipModel {
    return { name, icon: name, label, earlier: earlierWords(item, onRow) };
  }

  // Silent unless auto-merge is genuinely enabled — autoMergeEnabled
  // is `null` for a forge that can't report this at all, which must never render as "not enabled": strict ===
  // true, not a truthy check.
  function autoMergePill(
    pr: PullRequestItem,
    onRow = false,
  ): AttrChipModel | null {
    if (pr.autoMergeEnabled !== true) return null;
    // Where this app does the merging, not the forge, the chip says so
    // in words (the forge has no setting to point at).
    if (pr.autoMergeManager === 'dashboard')
      return {
        ...claimedChip('auto-merge', 'Auto-merge on', pr, onRow),
        note: holderNote(pr),
      };
    return claimedChip('auto-merge', 'Auto-merge on', pr, onRow);
  }

  // A row's marker for earlier data (#5127): two words on the row, the
  // reason for a screen reader. The notice above the list says it to
  // everyone else. No icon: an empty one would leave a gap.
  function earlierDataMarker(item: PullRequestItem): AttrChipModel | null {
    const forges = page.forges();
    if (!isEarlierRow(item, forges)) return null;
    // Saved rows moments old need no marker (#5995).
    const hosts = forges.filter((f) => f.forge === item.forge);
    if (hosts.length > 0 && hosts.every((f) => isQuietRestart(f, Date.now())))
      return null;
    return {
      name: 'earlier-data',
      label: EARLIER_DATA_LABEL,
      stale: {
        forge: item.forge,
        // The other way to be marked, a refused read, is in the past tense
        // already.
        message: isEarlierData(item.status)
          ? EARLIER_ROW_WHY
          : page.stateClaim(item).earlier,
        id: earlierWhyId(item),
      },
    };
  }

  // The attribute tier (#1563): something set on the pull request that holds
  // until someone changes it. The chips of a row's cluster, in one order:
  // auto-merge, draft, bot, auto-update. Draft and bot come
  // from the fields the row already has (a bot's pull request is the
  // server's `kind: dependency`). The Bots page is a bots-only overview, so
  // its rows leave the bot chip out: it would say the same on every row. The
  // dialog keeps it.
  function attributeChips(
    pr: PullRequestItem,
    showBot = true,
    onRow = false,
  ): AttrChipModel[] {
    // An armed row's pressed toggle says it, so the row has no Auto-merge
    // chip (#4686, #5886). The dialog has no toggle and keeps it.
    const chips: (AttrChipModel | null)[] = [
      onRow ? earlierDataMarker(pr) : null,
      onRow && pr.autoMerge ? null : autoMergePill(pr, onRow),
      pr.draft ? draftChip(pr, onRow) : null,
      showBot && pr.kind === 'dependency'
        ? { name: 'bot', icon: 'bot', label: 'Bot' }
        : null,
      autoUpdateChip(pr),
    ];
    return chips.filter((chip) => chip !== null);
  }

  // A row's Draft chip stands in for the "Draft pull request" note, so it
  // takes the note's id (a locked Merge is described by it) and, for a screen
  // reader, its words (#4655).
  function draftChip(pr: PullRequestItem, onRow: boolean): AttrChipModel {
    const chip = { name: 'draft', icon: 'draft', label: 'Draft' } as const;
    return onRow && pr.status?.reason === 'draft'
      ? { ...chip, id: page.statusAreaId(pr), more: 'pull request' }
      : chip;
  }

  // What a row already states without a note: the marker and the notice above
  // the list (#5127), the Draft chip or the Failed pill (#4655, #6482). The
  // pop-up keeps every note.
  function rowSays(
    item: PullRequestItem,
    status: NonNullable<PullRequestItem['status']>,
  ) {
    if (isSaidAbove(status)) return true;
    // A stack's numbered steps say the order (#5879).
    if (status.code === 'stacked') return !!item.stack;
    if (status.reason === 'draft') return item.draft;
    return (
      status.reason === 'ci_failing' &&
      ciRead(item, liveFold(item)).status === 'failure'
    );
  }

  // The pop-up passes withFix false: its footer already lists every action,
  // and it keeps the behind message while a rebase is requested.
  function statusShown(item: PullRequestItem, withFix: boolean) {
    const status = item.status;
    if (!status) return null;
    if (withFix && rowSays(item, status)) return null;
    if (page.ciWaitIsStale(item)) return null;
    if (waitSaysIt(item, status.code, withFix)) return null;
    if (chipSaysIt(item, status.code, withFix)) return null;
    // The pill already says it, and holds the reason (#3965).
    if (unconfirmedConflict(item) && status.code === 'conflict') return null;
    return status;
  }

  // The hidden words say behind, and a row's chip says conflict (#4578, #4655).
  function chipSaysIt(item: PullRequestItem, code: string, withFix: boolean) {
    if (!showsBehindStatus(code, withFix || !!behindFacts(item))) return true;
    return withFix && !!conflictChipText(item, '');
  }

  // Merge's slot, or an armed row's chip, says the wait in one line (#4528).
  function waitSaysIt(item: PullRequestItem, code: string, withFix: boolean) {
    if (
      (code === 'checks_pending' || code === 'status_unknown') &&
      page.mergeWaitOf(item)
    )
      return true;
    return withFix && snapshotWaitsOnCi(item) && page.armedSaysCiWait(item);
  }

  // The claim an unconfirmed or confirmed conflict carries while the forge
  // can't be asked (#3994, #4655).
  function conflictEarlier(
    item: PullRequestItem,
    withFix: boolean,
  ): string | null {
    const claim = page.stateClaim(item);
    if (claim.state !== 'carried_over' && !isEarlierData(item.status))
      return null;
    const words = withFix ? claim.brief : claim.earlier;
    return words || null;
  }

  // The action that clears the warning sits under its words (#1943). The
  // server names it; the row leaves its own copy out. The slot keeps the
  // button's height while the server names an action, so the block keeps its
  // size when the button goes (queued, hidden). An armed row's one button is
  // Cancel auto-merge, so its warning is words only (#4971).
  function fixShown(
    item: PullRequestItem,
    status: PullRequestItem['status'],
    withFix: boolean,
  ): boolean {
    return (
      withFix &&
      !!status?.action &&
      status.action !== 'update_branch' &&
      !findAction(item, 'cancel_auto_merge')
    );
  }

  // The words of the block: the box the server worded (#8934), or the status's
  // own long ones where it has no short form.
  function statusWords(
    item: PullRequestItem,
    status: PullRequestItem['status'],
    notice: RowNotice | null,
  ) {
    if (!notice) return { message: status?.message ?? '', next: status?.next };
    return {
      message: notice.title,
      next: notice.line,
      level: notice.level,
      second: notice.second,
      stopId: notice.stop ? stoppedFacts(item)?.id : undefined,
    };
  }

  // What the status block is drawn from, on a row and in the dialog; null
  // when there is nothing to say.
  function statusModel(item: PullRequestItem, withFix: boolean) {
    const status = statusShown(item, withFix);
    const unconfirmed = unconfirmedConflict(item);
    const earlier =
      unconfirmed || status?.code === 'conflict'
        ? conflictEarlier(item, withFix)
        : null;
    const notice = rowNotice(item, status, earlier !== null);
    if (!status && !notice) return null;
    return {
      // Merge is described by the words alone, never by the button beside
      // them.
      id: page.statusAreaId(item),
      ...statusWords(item, status, notice),
      // From the server's reason, never the message (#7576).
      help: mergeHelpLink(status?.reason),
      fix: fixShown(item, status, withFix),
      // The block took the Conflicting pill's place, so it carries the same
      // earlier-answer claim while the forge can't be asked.
      earlier,
    };
  }

  // The pipeline on the pill of the pull request that will close an issue:
  // the pull request row's own badge, so the word, glyphs and counts are the
  // same. Nothing for a pull request with no checks, which keeps the plain
  // pill.
  function linkedCi(pr: LinkedPullRequest): PillCi | null {
    // A linked pull request carries only the older boolean: map it to the row's.
    const item = {
      ...pr,
      runAwaitingApproval: pr.awaitingWorkflowApproval
        ? 'waiting'
        : 'not_waiting',
    } as unknown as PullRequestItem;
    const { status, awaiting, model } = ciModel(item);
    // A list that is still being counted keeps its pill: the word is true and
    // the name says why there is no count.
    const counting = item.checksIncomplete === true && status !== 'none';
    // Only a pull request with nothing to say keeps the plain pill. A
    // cancelled, all-skipped or unknown one has counts, so it keeps its word.
    const { counts } = ciRead(item, liveFold(item)).read;
    const counted = checkSegments(counts).length > 0;
    if (!counted && !awaiting && !counting) return null;
    return {
      badge: { model, earlier: page.stateClaim(item).earlier },
      label: model.word,
      said: model.name,
      count: model.count,
    };
  }

  return {
    linkedCi,
    ciModel,
    ciPillProps,
    conflictReasonId,
    conflictReasonOf,
    conflictFacts,
    mergeFacts,
    stoppedFacts,
    autoMergePill,
    attributeChips,
    statusShown,
    statusModel,
  };
}
