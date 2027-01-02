import { type ClosingIssue, closingRow } from '#lib/closing-issues.js';
import { findAction, statusAction } from '#lib/data/allowed-actions.js';
import { ifMerging } from '#lib/data/auto-merge-adapter.js';
import type { DashboardStore } from '#lib/data/dashboard-store.svelte.js';
import { isEarlierData } from '#lib/data/earlier-data.js';
import type {
  AutoMergeOffer,
  AutoUpdateOffer,
  CloseOffer,
  DependabotCommand,
  DependabotOffer,
  MergeOffer,
  RenovateOffer,
  UpdateBranchOffer,
} from '#lib/data/offers.js';
import { domSafeId, prKey } from '#lib/data/pull-key.js';
import type {
  ActionState,
  Forge,
  IssueDialogItem,
  IssueItem,
  PullRequestItem,
} from '#lib/data/wire.js';
import * as Filters from '#lib/filters.js';
import {
  type LinkedPullRequest,
  linkedRow,
} from '#lib/linked-pull-requests.js';
import { onPhone } from '#lib/ui/dom.js';
import {
  armedRowChip,
  buildWaitChip,
  type Chip,
  carriedOverChip,
  type MergeWait,
  sayCarriedOver,
} from '#lib/wait-chip.js';
import { armedRowActions } from './armed-row-actions.js';
import type { createRowCells } from './index.js';
import type { IssuePart } from './issue-list.svelte.js';
import { mergeIsSolid, solidBeside } from './one-solid.js';
import type { PullRow } from './pull-list.svelte.js';
import type { QueueOffer } from './QueueButton.svelte';
import type { createRowChips } from './row-chips.js';
import { rowCloseLock } from './row-close-lock.js';
import {
  dedupeRetryButtons,
  isBuilt,
  isDependabot,
  isRenovate,
  unlessRetrySaid,
} from './row-dom.js';
import type { RowFields } from './row-fields.js';
import {
  autoUpdateBesideMerge,
  autoUpdateHasRoom,
  conflictShown,
  earlierWhyId,
  linkOutOf,
  rerunOnRow,
  updateBranchFits,
  withoutAutoUpdateChip,
} from './row-values.js';

type Chips = ReturnType<typeof createRowChips>;
type Item = PullRequestItem;

export type RowPartsPage = Pick<
  Chips,
  | 'attributeChips'
  | 'ciPillProps'
  | 'mergeFacts'
  | 'statusModel'
  | 'stoppedFacts'
> & {
  view: () => string;
  /** What the title box searches for, lower-cased; empty when nothing (#8468). */
  searchTerm: () => string;
  pullFields: () => RowFields;
  issueFields: () => RowFields;
  // Whether the last resize measured the rows' notes as one line.
  oneLine: () => boolean;
  dashboard: DashboardStore<Forge, PullRequestItem, IssueItem>;
  mergeState: Record<string, ActionState>;
  closeState: Record<string, ActionState>;
  rowCells: ReturnType<typeof createRowCells>;
  feedbackUI: { decorateRow: (row: HTMLElement, key: string) => void };
  linkedCi: Parameters<typeof linkedRow>[3];
  milestoneOpens: {
    onOpenIssue: (item: IssueDialogItem, triggerId: string) => void;
    onOpenLinked: (linked: LinkedPullRequest, triggerId: string) => void;
  };
  isSettled: (pr: Item) => boolean;
  mergeActionCell: (pr: Item) => HTMLElement | null;
  mergeOffer: (pr: Item) => MergeOffer | null;
  statusFixCell: (pr: Item) => HTMLElement | null;
  armedChipOf: (pr: Item) => Chip | null;
  autoMergeWaitChip: (pr: Item) => HTMLElement | null;
  queuedWaitChip: (pr: Item) => HTMLElement | null;
  unarmedWaitChip: (pr: Item) => HTMLElement | null;
  conflictWarnsAlone: (pr: Item) => boolean;
  rowActionCell: (
    pr: Item,
    settledRow: boolean,
    mergeAction: HTMLElement | MergeOffer | null,
  ) => HTMLElement | MergeOffer | RenovateOffer | DependabotOffer | null;
  rebaseBesideMerge: (
    pr: Item,
  ) => HTMLElement | RenovateOffer | DependabotOffer | null;
  rowCancelOffer: (
    pr: Item,
    words?: string,
    describedby?: string,
  ) => AutoMergeOffer | null;
  rowEnableOffer: (pr: Item) => AutoMergeOffer | null;
  /** The Auto-update switch, which sits beside Auto-merge (#5886). */
  rowAutoUpdateOffer: (pr: Item) => AutoUpdateOffer | null;
  rowWaitOf: (pr: Item) => MergeWait | null;
  rowRenovateRebase: (pr: Item) => RenovateOffer | null;
  dependabotCommand: (
    pr: Item,
    action: 'rebase',
  ) => DependabotCommand | 'confirm' | 'requested' | null;
  dependabotOffer: (pr: Item) => DependabotOffer | null;
  mergeBusy: (pr: Item) => boolean;
  rowUpdateBranch: (pr: Item) => UpdateBranchOffer | null;
  rowCloseOffer: (pr: Item) => CloseOffer | null;
  /** The line of a row whose queued checks no runner can take (#8058). */
  runnerWait: (pr: Item, queued: boolean) => string | undefined;
  queueOffer: (pr: Item) => QueueOffer | null;
  openDetailsDialog: (
    pr: Item,
    triggerId: string,
    fallbackFocusId?: string,
    atNewestComment?: boolean,
    atRelated?: boolean,
  ) => void;
  openClosingIssue: (pr: Item, issue: ClosingIssue, triggerId: string) => void;
  openIssueDialog: (
    issue: IssueItem,
    triggerId: string,
    fallbackFocusId?: string,
    atRelated?: boolean,
    atSection?: 'sub-issues' | 'blocked-by',
  ) => void;
  openLinkedPullRequest: (linked: LinkedPullRequest, triggerId: string) => void;
};

// What the pull request and issue lists draw for one item: the row's facts and
// the controls built for it (#6975). The page owns the state and the actions,
// and hands them in.
export function createRowParts(page: RowPartsPage) {
  const {
    armedChipOf,
    attributeChips,
    autoMergeWaitChip,
    ciPillProps,
    closeState,
    conflictWarnsAlone,
    dashboard,
    dependabotCommand,
    dependabotOffer,
    feedbackUI,
    isSettled,
    linkedCi,
    mergeActionCell,
    mergeBusy,
    mergeFacts,
    mergeOffer,
    milestoneOpens,
    openClosingIssue,
    openDetailsDialog,
    openIssueDialog,
    openLinkedPullRequest,
    queueOffer,
    queuedWaitChip,
    rebaseBesideMerge,
    rowActionCell,
    rowCancelOffer,
    rowCells,
    rowCloseOffer,
    rowAutoUpdateOffer,
    rowEnableOffer,
    rowRenovateRebase,
    rowUpdateBranch,
    rowWaitOf,
    runnerWait,
    statusFixCell,
    statusModel,
    stoppedFacts,
    unarmedWaitChip,
  } = page;
  // The reason a step of a stack waits, said to a screen reader only: the
  // numbered steps show the order to everyone else (#5879).
  function waitsOnOf(pr: PullRequestItem): string | undefined {
    const blocked = findAction(pr, 'merge')?.blocked;
    return pr.stack && blocked?.code === 'stacked'
      ? blocked.message
      : undefined;
  }

  // What it is waiting on, in its own place above the actions (#1375). The
  // row draws its own Renovate control; the other fixes are built here.
  function statusOf(pr: PullRequestItem, settledRow: boolean) {
    const status = settledRow ? null : statusModel(pr, true);
    const renovateFixes = fixes(status, pr, 'renovate_rebase');
    const dependabotFixes = fixes(status, pr, 'dependabot_rebase');
    const fix =
      status?.fix && !renovateFixes && !dependabotFixes
        ? statusFixCell(pr)
        : null;
    return { status, fix, renovateFixes, dependabotFixes };
  }

  function fixes(
    status: ReturnType<RowPartsPage['statusModel']> | null,
    pr: PullRequestItem,
    action: 'renovate_rebase' | 'dependabot_rebase',
  ) {
    return !!status?.fix && statusAction(pr) === action;
  }

  // An armed wait draws no chip, a wait the pill has seen end included: the
  // toggle and the pop-up say why (#4663, #5886). A queued action (Update
  // branch at the rate-limit reset) keeps its chip and its Cancel over the
  // unarmed wait: it is the one thing the person asked for and can undo.
  function waitsOf(pr: PullRequestItem) {
    const armedWait = autoMergeWaitChip(pr);
    const heldWait = armedWait ?? queuedWaitChip(pr);
    const unarmedWait = heldWait ? null : unarmedWaitChip(pr);
    const queued = !armedWait && !!heldWait;
    return { armedWait, heldWait, queued, rowWait: heldWait ?? unarmedWait };
  }

  // A row carried over from earlier data draws one chip (#6880): the waiting
  // chip takes the marker's words, id and place, and stands in for the row's
  // own wait, which was read from that old data. A queued action keeps its
  // chip and Cancel, so that chip takes the words instead.
  function carriedOf(
    pr: PullRequestItem,
    { armedWait, queued, rowWait }: ReturnType<typeof waitsOf>,
  ) {
    const chips = attributeChips(pr, page.view() !== 'bots', true);
    const merge = mergeFacts(pr, true);
    const stale = chips.find((chip) => chip.name === 'earlier-data')?.stale;
    if (!stale) return { chips, merge, armedWait, rowWait };
    const others = chips.filter((chip) => chip.name !== 'earlier-data');
    if (queued && rowWait) {
      sayCarriedOver(rowWait, stale);
      return { chips: others, merge, armedWait, rowWait };
    }
    const carried = buildWaitChip(carriedOverChip(stale.message), {
      source: 'auto-merge',
      subject: `${pr.repo}#${pr.number}`,
      tipId: stale.id,
    });
    // The marker's class, which says which rows are old.
    carried.classList.add('earlier-data');
    return {
      chips: others,
      // It no longer says "Checking for conflicts", so the merge state may
      // (#4531).
      merge: { ...merge, lineSaysChecking: false },
      // With the armed wait's chip undrawn, the toggle says its words.
      armedWait: null,
      rowWait: carried,
    };
  }

  // A merge the forge never ran is the one armed state that offers Merge
  // again (#7182): the schedule will not fire by itself.
  function actionWithheld(
    pr: PullRequestItem,
    armed: boolean,
    settledRow: boolean,
  ) {
    if (armed) return pr.autoMerge?.code !== 'forge_has_not_merged';
    return !settledRow && conflictWarnsAlone(pr);
  }

  // The row draws one control: the action the server marked primary, or,
  // while Merge is locked, the greyed Merge with its reason. Every other
  // action is in the details pop-up's footer, built by the same functions
  // (#943). With auto-merge armed that one control is Cancel auto-merge,
  // whatever the primary action is (#4971).
  function controlsOf(pr: PullRequestItem, settledRow: boolean) {
    const mergeAction = settledRow ? mergeActionCell(pr) : mergeOffer(pr);
    const armed = !settledRow && !!findAction(pr, 'cancel_auto_merge');
    const rowAction = actionWithheld(pr, armed, settledRow)
      ? null
      : rowActionCell(pr, settledRow, mergeAction);
    const isMergeAction = !!rowAction && rowAction === mergeAction;
    const rebase = isMergeAction ? rebaseBesideMerge(pr) : null;
    const merge =
      isMergeAction && !(mergeAction instanceof HTMLElement)
        ? mergeAction
        : null;
    // The bar's controls in order. The row draws a Renovate one among them
    // and Update branch after them itself, so what is built here goes in
    // ahead of the Renovate one or after it.
    const controls = [merge ? null : rowAction, rebase];
    // Whether the column holds Rerun failed: not when armed, nor when the
    // forge is read only and there is no button to draw.
    const rerun =
      rerunOnRow(pr) && rowAction !== null && rowAction !== mergeAction;
    return { armed, merge, controls, rerun };
  }

  // While the cancel runs the switch is busy and keeps its focus (#6508). An
  // armed wait with no chip of its own says its words on the toggle.
  function cancelOf(
    pr: PullRequestItem,
    armed: boolean,
    armedWait: HTMLElement | null,
  ) {
    if (!armed) return null;
    const chip = armedChipOf(pr);
    const stopped = stoppedFacts(pr);
    return rowCancelOffer(
      pr,
      !armedWait && chip && !stopped ? armedRowChip(chip).tooltip : undefined,
      stopped?.id,
    );
  }

  // An unarmed wait says its status in the chip, or in the CI pill, and keeps
  // the action out of it: Enable auto-merge sits in the action column (#5064).
  function enableOf(
    pr: PullRequestItem,
    armed: boolean,
    heldWait: HTMLElement | null,
  ) {
    return !heldWait && !armed && rowWaitOf(pr) ? rowEnableOffer(pr) : null;
  }

  function cureOf(pr: PullRequestItem, armed: boolean) {
    if (!armed) return null;
    return armedRowActions(pr, conflictShown(pr) || mergeBusy(pr), {
      // updateOf decides it, for an armed row and any other.
      update: () => null,
      renovate: () => rowRenovateRebase(pr),
      dependabot: () => dependabotCommand(pr, 'rebase'),
    });
  }

  // Close, which the row draws after the others.
  function closeOf(
    pr: PullRequestItem,
    settledRow: boolean,
    { armed }: ReturnType<typeof controlsOf>,
    fix: HTMLElement | null,
  ) {
    if (settledRow || armed || conflictWarnsAlone(pr)) return null;
    return unlessRetrySaid(rowCloseOffer(pr), [fix].filter(isBuilt));
  }

  // Where each control goes: the row's Renovate or Dependabot one, and what
  // was built here on either side of it.
  function barOf(
    { merge, controls }: ReturnType<typeof controlsOf>,
    cure: ReturnType<typeof cureOf>,
  ) {
    const renovateAt = controls.findIndex(
      (control) => control !== null && !(control instanceof HTMLElement),
    );
    const ownAt = renovateAt < 0 ? controls.length : renovateAt;
    const own = controls[ownAt];
    return {
      renovate: cure?.renovate ?? (isRenovate(own) ? own : null),
      dependabot: cure?.dependabot ?? (isDependabot(own) ? own : null),
      // Merge leads the bar, so what is built goes after it.
      leading: merge ? [] : controls.slice(0, ownAt).filter(isBuilt),
      actions: merge
        ? controls.filter(isBuilt)
        : controls.slice(ownAt + 1).filter(isBuilt),
    };
  }

  // The row's main keyboard target says why a marked row is earlier data.
  function drawnOf(
    pr: PullRequestItem,
  ): NonNullable<PullRow<ClosingIssue>['drawn']> {
    return ({ row, titleCell, statusCell }) => {
      const title = titleCell.querySelector('button.title');
      if (isEarlierData(pr.status))
        title?.setAttribute('aria-describedby', earlierWhyId(pr));
      else title?.removeAttribute('aria-describedby');
      dedupeRetryButtons(statusCell);
      feedbackUI.decorateRow(row, prKey(pr));
    };
  }

  function detailsOf(pr: PullRequestItem) {
    const key = prKey(pr);
    const term = page.searchTerm();
    return {
      rowKey: key,
      term,
      item: pr,
      fields: page.pullFields(),
      logoUrl: dashboard.repos.get(Filters.repoKey(pr.forge, pr.repo))?.logoUrl,
      triggerId: `details-trigger-${domSafeId(key)}`,
      onOpen: (triggerId: string) => openDetailsDialog(pr, triggerId),
      detailsRef: {
        forge: pr.forge,
        repo: pr.repo,
        subject: 'pull-request' as const,
        number: pr.number,
      },
      pills: [
        closingRow(key, pr.repo, pr.closesIssues, term),
        closingRow(`${key}:refs`, pr.repo, pr.refsIssues, term),
      ],
      onOpenLinked: (issue: ClosingIssue, triggerId: string) =>
        openClosingIssue(pr, issue, triggerId),
      onOpenRelated: (triggerId: string) =>
        openDetailsDialog(pr, triggerId, '', false, true),
      // The comment pill opens the dialog at the comments, the newest one it
      // lists (#3744, #5002).
      review: {
        item: pr,
        triggerId: `review-pill-${domSafeId(key)}`,
        onOpen: (triggerId: string) =>
          openDetailsDialog(pr, triggerId, '', true),
      },
    };
  }

  // The row's Auto-update switch, where nothing follows it (#5886), or beside a
  // live Merge on a running row (#7714).
  function autoUpdateOf(
    pr: Item,
    ci: { status: string },
    autoMerge: unknown,
    following: readonly unknown[],
    merge: MergeOffer | null,
  ) {
    const conflictAlone = conflictWarnsAlone(pr);
    // A running row with a live Merge has the left slot to itself (#7714).
    const room =
      autoUpdateHasRoom({
        autoMerge,
        conflictAlone,
        following: [merge, ...following],
      }) ||
      autoUpdateBesideMerge({
        autoMerge,
        merge: mergeIsSolid(merge) ? merge : null,
        running: ci.status === 'pending',
        openThreads: (pr.unresolvedThreads ?? 0) > 0,
        conflictAlone,
        following,
      });
    return room ? rowAutoUpdateOffer(pr) : null;
  }

  // The Update branch the server lists for this row, before the two-control
  // rule. The Auto-update switch yields to it even where it is not drawn.
  function updateOf(
    pr: PullRequestItem,
    settledRow: boolean,
    fix: HTMLElement | null,
    before: (MergeOffer | CloseOffer | null)[],
  ) {
    if (settledRow) return null;
    return unlessRetrySaid(rowUpdateBranch(pr), [fix].filter(isBuilt), before);
  }

  // Update branch takes a place only while the others leave one (#8472). An
  // Open link beside a live solid button is not drawn, so takes none. What the
  // board builds is the row's main control, so it stands right of Update
  // branch: appended after it, not ahead of it.
  function placed(
    behind: UpdateBranchOffer | null,
    bar: ReturnType<typeof barOf>,
    row: {
      merge: MergeOffer | null;
      links: ReturnType<typeof linkOutOf>;
      taken: readonly unknown[];
    },
  ) {
    const { renovate, dependabot } = bar;
    const solid = solidBeside({
      mergeAction: row.merge,
      renovate,
      dependabot,
      renovateFix: null,
      dependabotFix: null,
    });
    const fits = updateBranchFits([
      ...row.taken,
      renovate,
      dependabot,
      ...bar.leading,
      ...bar.actions,
      row.merge,
      row.links.resolve,
      row.links.open && !solid,
    ]);
    const update = fits ? behind : null;
    if (!update || renovate || dependabot)
      return { update, leading: bar.leading, actions: bar.actions };
    return { update, leading: [], actions: [...bar.leading, ...bar.actions] };
  }

  // What the pull request list draws for one pull request.
  function pullPart(pr: PullRequestItem): PullRow<ClosingIssue> {
    // Found already merged or closed: the badge replaces Merge, and nothing
    // else on the row has anything left to do. The row draws the rest of the
    // offers itself.
    const settledRow = isSettled(pr);
    const found = controlsOf(pr, settledRow);
    const { armed, merge } = found;
    const { status, fix, renovateFixes, dependabotFixes } = statusOf(
      pr,
      settledRow,
    );
    const waits = waitsOf(pr);
    const { chips, merge: state, armedWait, rowWait } = carriedOf(pr, waits);
    const rowCancel = cancelOf(pr, armed, armedWait);
    const rowEnable = enableOf(pr, armed, waits.heldWait);
    const autoMerge = ifMerging(
      rowCancel ?? rowEnable,
      page.mergeState[prKey(pr)],
    );
    const closeLock = settledRow
      ? null
      : rowCloseLock(pr, closeState[prKey(pr)]);
    // The pill's own read, which Auto-update beside Merge asks too (#7714).
    const ci = ciPillProps(pr, true, true);
    const cure = cureOf(pr, armed);
    const close = closeOf(pr, settledRow, found, fix);
    const bar = barOf(found, cure);
    const { renovate, dependabot } = bar;
    const links = linkOutOf(pr, settledRow, armed, mergeBusy(pr), found.rerun);
    const behind = updateOf(pr, settledRow, fix, [merge, close]);
    // An armed row never queues from the row (#4971): that is in the pop-up.
    const queue = armed ? null : queueOffer(pr);

    // Beside Auto-merge, where nothing is behind to update by hand.
    const autoUpdate = autoUpdateOf(
      pr,
      ci,
      autoMerge,
      [
        close,
        renovate,
        dependabot,
        behind,
        bar.leading.length ? bar.leading : null,
        bar.actions.length ? bar.actions : null,
      ],
      merge,
    );
    const { update, leading, actions } = placed(behind, bar, {
      merge,
      links,
      taken: [autoMerge, close],
    });

    return {
      row: {
        ...detailsOf(pr),
        release: page.view() === 'releases',
        closed: settledRow,
        // The style sheet lays an armed cell out by this and not by the
        // Cancel button, which stays, busy, while the request runs. An
        // unarmed wait with Enable auto-merge is laid out the same way: a
        // chip and one secondary button share the CI pill's line, so the row
        // is no taller than a chipless one (#5064).
        armed: armed || rowEnable !== null,
        autoMerge,
        autoUpdate,
        // The switch says it, so the row has no Auto-update chip beside it
        // (#5886). A row with no switch keeps the chip.
        chips: withoutAutoUpdateChip(chips, autoUpdate !== null),
        status,
        waitsOn: waitsOnOf(pr),
        closeLock,
        queue,
        mergeAction: merge,
        close,
        renovate,
        renovateFix: renovateFixes ? rowRenovateRebase(pr) : null,
        dependabot,
        dependabotFix: dependabotFixes ? dependabotOffer(pr) : null,
        update,
        // A confirmed conflict or a stopped auto-merge has its one way out on
        // the forge's own page (#5886).
        ...links,
        // The CI slot (state and outcome, fixed size) sits beside the
        // attribute cluster (#1563).
        ci,
        runnerWait: runnerWait(pr, !settledRow && ci.model.word === 'Queued'),
        merge: state,
        milestoneOpens,
      },
      built: { wait: rowWait, leading, actions, fix },
      drawn: drawnOf(pr),
    };
  }

  // What the issue list draws for one issue.
  function issuePart(issue: IssueItem): IssuePart<LinkedPullRequest> {
    const key = prKey(issue);
    const row = {
      rowKey: key,
      term: page.searchTerm(),
      item: issue,
      fields: page.issueFields(),
      logoUrl: dashboard.repos.get(Filters.repoKey(issue.forge, issue.repo))
        ?.logoUrl,
      triggerId: `details-trigger-${domSafeId(key)}`,
      onOpen: (triggerId: string) => openIssueDialog(issue, triggerId),
      detailsRef: {
        forge: issue.forge,
        repo: issue.repo,
        subject: 'issue' as const,
        number: issue.number,
      },
      pills: [
        linkedRow(
          key,
          issue.repo,
          issue.linkedPullRequests,
          linkedCi,
          'closes',
        ),
        linkedRow(
          `${key}:refs`,
          issue.repo,
          issue.referencedByPullRequests,
          linkedCi,
          'refs',
        ),
      ],
      onOpenLinked: openLinkedPullRequest,
      onOpenRelated: (triggerId: string) =>
        openIssueDialog(issue, triggerId, '', true),
      onOpenSection: (
        section: 'sub-issues' | 'blocked-by',
        triggerId: string,
      ) => openIssueDialog(issue, triggerId, '', false, section),
      milestoneOpens,
    };
    return { kind: 'row', row };
  }

  function placeAllNotes() {
    const layout = { oneLine: page.oneLine(), phone: onPhone() };
    for (const row of document.querySelectorAll<HTMLElement>('#pr-rows .row'))
      rowCells.placeNotes(row, layout);
  }

  return { pullPart, issuePart, placeAllNotes };
}
