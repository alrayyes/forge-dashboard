// Opening a pull request or an issue from the address, a pill or a link,
// moved out of Dashboard (#6987). The board's own dialog (its footer, and the
// poll that follows its row) stays with the page, which hands this what it
// needs of it.

import {
  ADDRESS_CANDIDATES,
  createFocusChain,
  POPUP_CANDIDATES,
} from '#lib/address-focus.js';
import type { ClosingIssue } from '#lib/closing-issues.js';
import {
  findAddressedIssue,
  missingIssueNote,
  parseIssueAddress,
} from '#lib/closing-issues.js';
import { domSafeId, prKey, sameAddress } from '#lib/data/pull-key.js';
import { lookUpPullRequest } from '#lib/data/pull-lookup.js';
import type {
  IssueDialogItem,
  IssueItem,
  PullRequestItem,
} from '#lib/data/wire.js';
import { detailsCache, detailsKey } from '#lib/details-cache.js';
import { forgeLabelOf } from '#lib/forges.js';
import { createIssueActions } from '#lib/issue-dialog-actions.js';
import {
  type IncomingRows,
  incomingRows,
  mergeRows,
  type OutgoingRows,
  outgoingRows,
  rowsOf,
} from '#lib/issue-references.js';
import {
  type LinkedPullRequest,
  linkedFold,
  linkedPillId,
  missingNote,
  opensPullChecks,
  parsePullRequestAddress,
  withBoardState,
} from '#lib/linked-pull-requests.js';
import type { LockInfo } from '#lib/lock-info.js';
import type PullRequestDetailsDialog from '#lib/PullRequestDetailsDialog.svelte';
import type {
  DetailsChrome,
  DetailsStatus,
} from '#lib/PullRequestDetailsDialog.svelte';
import { createPopupLinks, type PopupLinks } from '#lib/popup-links.js';
import { rateLimitReasonText } from '#lib/rate-limit.js';
import { createReferencePrefetcher } from '#lib/reference-prefetch.js';
import { probeReference } from '#lib/reference-probe.js';
import { relatedBandData } from '#lib/related-band.js';
import { drawnFallback } from '#lib/ui/dom.js';
import {
  addressFocus,
  attributesSignature,
  dropFromAddress,
  labelsOf,
  noOutgoing,
  type ReadOnlyPull,
} from './dialog-values.js';
import { createIssueHeader } from './issue-header.js';
import { createPullRelated } from './pull-related.js';

type References = Parameters<typeof outgoingRows>[0];

export type Following = {
  dialog: () => PullRequestDetailsDialog | undefined;
  dashboard: PopupLinks['dashboard'];
  pullsView: boolean;
  // The address's query, read once.
  search: string;
  // The board's own dialog, on a row it lists.
  openBoard: (
    item: PullRequestItem,
    triggerId: string,
    fallbackFocusId?: string,
  ) => void;
  // A row's checks dialog; `opener` takes the focus back when it closes.
  openChecks: (item: PullRequestItem, opener?: HTMLElement) => Promise<void>;
  // Another kind of dialog is taking over from the board's.
  leaveBoardDialog: () => void;
  // Escape ends an open comment field of the board's dialog first.
  escapeBoard: () => boolean;
  detailsStatus: (item: PullRequestItem) => DetailsStatus;
  headerParts: Parameters<typeof createIssueHeader>[0]['headerParts'];
  linkedCi: Parameters<typeof createIssueHeader>[0]['linkedCi'];
  // features/hidden-pulls, which this can't import.
  hidden: {
    footer: (
      item: PullRequestItem,
      dialog: {
        holds: () => boolean;
        render: (chrome: DetailsChrome) => void;
        close: () => Promise<unknown> | undefined;
        rowId: string;
      },
    ) => unknown;
    say: (text: string) => void;
  };
  announce: (text: string) => void;
  refresh: () => Promise<unknown>;
  locks: {
    proactiveActionLockReason: (at: { forge: string }) => LockInfo | null;
    rateLimitedReason: (forge: string) => string;
  };
};

export function createFollowing(page: Following) {
  const { dashboard } = page;
  // The issue the open dialog shows, and the updatedAt the snapshot had for
  // it when the dialog last read the forge (undefined while the snapshot
  // does not list it). The dialog draws its status from its own details, so
  // a close or a reopen in the forge reaches it through a re-read.
  let afterDetailsClosed: (() => void) | null = null;
  // Bumped each time a dialog opens. An answer that was asked for before the
  // reader opened another one is stale and opens nothing (#4328).
  let dialogOpens = 0;
  // Where focus goes when the last dialog of a chain closes (#4351, #4360).
  // A dialog opened with any trigger but the chain's ends the chain, whatever
  // way the earlier one ended; `end` is the only place it is cleared.
  const chain = createFocusChain(
    (id) => (document.getElementById(id)?.getClientRects().length ?? 0) > 0,
  );
  const { swap: swapFocus, end: endChainUnlessSwap } = chain;
  let issueDialog: {
    forge: string;
    repo: string;
    number: number;
    seenUpdatedAt: string | undefined;
    // The row's reference, and a fingerprint of what the attributes show
    // (labels and the pills), so a poll redraws them only when they change.
    item: IssueDialogItem;
    // What the issue itself refers to, as its details list it (#4272).
    outgoing: OutgoingRows;
    // What refers to the issue, as its details list it, merged or closed
    // pull requests included (#4462).
    found: IncomingRows;
    shown: string;
    // The number as a pull request, should the read say it is one: taken at
    // the open, so a change while that read is out is still read (#4327).
    asPull: ReadOnlyPull;
  } | null = null;

  let readOnlyPull: ReadOnlyPull | null = null;

  function readOnlyPullAt(at: {
    forge: string;
    repo: string;
    number: number;
  }): ReadOnlyPull {
    return {
      forge: at.forge,
      repo: at.repo,
      number: at.number,
      seenUpdatedAt: dashboard.pulls.find((p) => sameAddress(at, p))?.updatedAt,
    };
  }

  // It has no footer to redraw, so a change to its pull request (one that
  // leaves the board included) only reads the details again, which patches
  // what differs (#4327).
  function followReadOnlyPull() {
    const open = readOnlyPull;
    if (!open || !page.dialog()) return;
    const now = dashboard.pulls.find((p) => sameAddress(open, p))?.updatedAt;
    if (now === open.seenUpdatedAt) return;
    open.seenUpdatedAt = now;
    void page
      .dialog()
      ?.reload()
      .then((ok) => {
        // A read that failed is tried again on the next snapshot.
        if (!ok && readOnlyPull === open) open.seenUpdatedAt = null;
      });
  }

  // From dashboard.issues, which every page fills: the dialog opens on all of
  // them, and issueRows.raw holds the Issues page's list only.
  function listedIssue(
    forge: string,
    repo: string,
    number: number,
    issues: IssueItem[] = dashboard.issues,
  ): IssueItem | undefined {
    return issues.find(
      (i) => i.forge === forge && i.repo === repo && i.number === number,
    );
  }

  function followIssueDialog(issues: IssueItem[]) {
    const open = issueDialog;
    if (!open || !page.dialog()) return;
    const listed = listedIssue(open.forge, open.repo, open.number, issues);
    if (listed) {
      // The pills come from the snapshot, not from the forge read, so they
      // follow every poll; the labels come along with them.
      const item = {
        ...open.item,
        ...listed,
        ...mergeRows(rowsOf(listed), open.found),
      };
      const shown = attributesSignature(item, open.outgoing);
      if (shown !== open.shown) {
        const relabelled = labelsOf(open.item) !== labelsOf(item);
        open.item = item;
        open.shown = shown;
        const status = issueStatus(item, open.outgoing);
        page
          .dialog()
          ?.setAttributes(
            relabelled ? status.attributes : undefined,
            status.related,
          );
      }
    }
    const now = listed?.updatedAt;
    if (now === open.seenUpdatedAt) return;
    open.seenUpdatedAt = now;
    void page
      .dialog()
      ?.reload()
      .then((ok) => {
        // A read that failed is tried again on the next snapshot.
        if (!ok && issueDialog === open) open.seenUpdatedAt = undefined;
      });
  }

  // Close, Close with a comment and Reopen, in the state pill's menu.
  const issueActions = createIssueActions({
    render: (chrome) => page.dialog()?.setChrome(chrome),
    showClosed: (closed) =>
      page.dialog()?.setHeaderState(issueStateElement(closed)),
    refresh: () => {
      // The user's own comment, close or reopen: never show details from
      // before it (#4194).
      page.dialog()?.forget();
      void page.dialog()?.reload();
      page.refresh().catch(() => {});
    },
    announce: (text) => page.announce(text),
    forgeLock: (forge) => page.locks.proactiveActionLockReason({ forge }),
    rateLimitReason: (forge, resetsAt) =>
      resetsAt
        ? rateLimitReasonText(forgeLabelOf(forge), resetsAt)
        : page.locks.rateLimitedReason(forge),
    forgeLabel: (forge) => forgeLabelOf(forge),
  });

  function openIssueDialog(
    item: IssueDialogItem,
    triggerId: string,
    fallbackFocusId = '',
    atRelated = false,
    atSection?: 'sub-issues' | 'blocked-by',
  ) {
    dialogOpens++;
    endChainUnlessSwap(triggerId);
    page.leaveBoardDialog();
    readOnlyPull = null;
    // Listed means an open issue. Anything else may be closed or a pull
    // request, so it has no state and no actions until its read answers
    // (#5089).
    const listed = listedIssue(item.forge, item.repo, item.number);
    issueActions.open({
      forge: item.forge,
      repo: item.repo,
      number: item.number,
      // Nothing here writes to a repository the board does not track.
      readOnly: !trackedRepo(item.forge, item.repo),
      unread: !listed,
    });
    issueDialog = {
      forge: item.forge,
      repo: item.repo,
      number: item.number,
      seenUpdatedAt: listed?.updatedAt,
      item,
      outgoing: noOutgoing(),
      found: rowsOf({}),
      shown: attributesSignature(item, noOutgoing()),
      asPull: readOnlyPullAt(item),
    };
    page.dialog()?.open(
      {
        ...item,
        subject: 'issue',
        status: {
          ...issueStatus(item, noOutgoing()),
          state: listed ? issueStateElement(false) : undefined,
        },
      },
      triggerId,
      fallbackFocusId,
      false,
      atRelated,
      atSection,
    );
  }

  // ---- a pull request named in the address (?pr=forge/owner/name/number) ----
  // An issue's pill links here. Once a real snapshot is in, the pop-up opens
  // on the pull request: on the board when it is listed there, else read
  // only, since a draft with drafts off or a hidden pull request has no
  // row to act from. One that is nowhere gets a plain note.
  let addressed = page.pullsView ? parsePullRequestAddress(page.search) : null;

  function openPullRequestReadOnly(
    item: PullRequestItem,
    triggerId = addressFocus(item),
    fallbackFocusId = drawnFallback(ADDRESS_CANDIDATES),
  ) {
    dialogOpens++;
    endChainUnlessSwap(triggerId);
    page.leaveBoardDialog();
    readOnlyPull = readOnlyPullAt(item);
    page
      .dialog()
      ?.open(
        { ...item, status: page.detailsStatus(item) },
        triggerId,
        fallbackFocusId,
      );
    // After open, so showModal never puts focus on Restore.
    const opened = dialogOpens;
    page.hidden.footer(item, {
      holds: () => opened === dialogOpens && !!page.dialog()?.isOpen(),
      render: (chrome) => page.dialog()?.setChrome(chrome),
      close: () => page.dialog()?.close(),
      rowId: addressFocus(item),
    });
  }

  // ---- a pill that opens the other kind of dialog where the reader is ----
  // A closing-issue pill on a pull request row opens that issue's dialog on
  // the Pull requests page, and a linked-pull-request pill on an issue row
  // opens that pull request's dialog on the Issues page. Neither loads the
  // other page first, so the reader keeps their filters and place.
  function openClosingIssue(
    pr: PullRequestItem,
    issue: ClosingIssue,
    triggerId: string,
  ) {
    openListedIssue(
      {
        forge: pr.forge,
        repo: issue.repo,
        number: issue.number,
        title: `Issue #${issue.number}`,
        url: issue.url,
      },
      triggerId,
    );
  }

  // Listed, the dialog has the row's filer; unlisted (closed, hidden, repo
  // not tracked), only what the caller knows, and it says if the forge can't.
  function openListedIssue(item: IssueDialogItem, triggerId: string) {
    openIssueDialog(
      findAddressedIssue(dashboard.issues, item) ?? item,
      triggerId,
      drawnFallback(POPUP_CANDIDATES),
    );
  }
  const milestoneOpens = {
    onOpenIssue: openListedIssue,
    onOpenLinked: openLinkedPullRequest,
  };
  // The pop-up's chip swaps the pop-up for the milestone's dialog (#6973).
  const popUpOpens = {
    ...milestoneOpens,
    leave: (then: (back: string) => void) => {
      const back = chain.origin();
      afterDetailsClosed = () => then(back);
      page.dialog()?.close();
    },
  };
  const { issueStateElement, issueStatus } = createIssueHeader({
    headerParts: page.headerParts,
    linkedCi: page.linkedCi,
    popUpOpens,
    trackedRepo: (forge, repo) => trackedRepo(forge, repo),
    followReference: (linked, triggerId) => followReference(linked, triggerId),
    followLinkedFromDialog: (item, linked) =>
      followLinkedFromDialog(item, linked),
  });

  // A `#12` or `owner/repo#12` in the dialog's text (#3744): the open dialog
  // closes, then the item's opens, with focus going back to what opened the
  // first. A pull request this page lists opens as one; anything else opens
  // as an issue, and the dialog says plainly if the forge cannot show it.
  // An item of a repository the dashboard does not track (#4269) is a forge
  // link that is warmed while the pointer or focus rests on it. A click
  // opens its dialog only once the forge has answered; before that it
  // returns false and the link is followed as it is, to the forge in a new
  // tab, which no browser blocks and which waits for nothing.
  const untrackedItems = createReferencePrefetcher({
    probe: (r) => probeReference(r),
    isKnown: (r) =>
      detailsCache.get(detailsKey({ ...r, subject: 'issue' })) !== undefined,
    remember: (r, details) =>
      detailsCache.set(detailsKey({ ...r, subject: 'issue' }), {
        details,
        readAt: Date.now(),
      }),
  });
  function warm(ref: Parameters<typeof untrackedItems.warm>[0]) {
    void untrackedItems.warm(ref);
  }

  const popups = createPopupLinks({
    dashboard,
    pullsView: () => page.pullsView,
    detailsDialog: () => page.dialog(),
    swapFocus: (triggerId) => swapFocus(triggerId),
    afterDetailsClosed: (run) => (afterDetailsClosed = run),
    untrackedReady: (ref) => untrackedItems.isReady(ref),
    openPull: page.openBoard,
    openIssue: openIssueDialog,
    openLinked: (linked, from) => void openLinkedPullRequest(linked, from),
  });
  const { followReference, trackedRepo } = popups;
  const relatedBand = createPullRelated({
    trackedRepo,
    followIssueFromDialog: (pr, issue) => followIssueFromDialog(pr, issue),
    warm,
    followReference,
  });

  // One dialog at a time: the pull request's closes, then the issue's opens
  // once its close has run, with focus returning to the pull request's title.
  function followIssueFromDialog(pr: PullRequestItem, issue: ClosingIssue) {
    const back = swapFocus(addressFocus(pr));
    afterDetailsClosed = () => openClosingIssue(pr, issue, back);
    page.dialog()?.close();
  }

  async function openLinkedPullRequest(
    linked: LinkedPullRequest,
    triggerId: string,
  ) {
    const wanted = {
      forge: linked.forge,
      repo: linked.repo,
      number: linked.number,
    };
    const note = document.getElementById('issue-address-note');
    if (note) note.hidden = true;
    const listed = dashboard.pulls.find((p) => sameAddress(wanted, p));
    // On the Pull requests page a listed one gets the board's own dialog,
    // with its actions; elsewhere, or when the board leaves it out, it is
    // read only.
    if (listed && page.pullsView) {
      page.openBoard(listed, triggerId, drawnFallback(POPUP_CANDIDATES));
      return;
    }
    const opens = dialogOpens;
    const looked = listed ? { found: listed } : await lookUpPullRequest(wanted);
    // The reader opened something else while the answer was on its way. That
    // dialog already settled the chain (endChainUnlessSwap), and clearing
    // here would erase the one it may have started since.
    if (opens !== dialogOpens) return;
    if ('found' in looked) {
      openPullRequestReadOnly(
        looked.found,
        triggerId,
        drawnFallback(POPUP_CANDIDATES),
      );
      return;
    }
    // Merged or closed, so the board leaves it out (#4477). The issues
    // route reads a pull request too, and the pop-up turns into the pull
    // request's once it answers, as for a `#12` in a description. If the
    // forge can't show it, that pop-up says why: this never closes empty.
    openIssueDialog(
      {
        ...wanted,
        title: `Pull request #${wanted.number}`,
        url: linked.url ?? '',
      },
      triggerId,
      drawnFallback(POPUP_CANDIDATES),
    );
  }

  // One dialog at a time: the issue's closes, then the pull request's opens
  // once its close has run, with focus returning to the issue's row pill.
  function followLinkedFromDialog(
    item: IssueDialogItem,
    linked: LinkedPullRequest,
  ) {
    const back = swapFocus(linkedPillId(prKey(item), linked));
    afterDetailsClosed = () => void openLinkedPullRequest(linked, back);
    page.dialog()?.close();
  }

  // A tapped approval notice adds `open=pipeline`: the checks, not the pop-up.
  const addressedChecks = opensPullChecks(page.search);

  // The address keeps the tapped notice until the checks are open, so the
  // reload that follows a failed load opens them.
  async function openAddressedChecks(item: PullRequestItem) {
    const back = drawnFallback([
      `pipeline-trigger-${domSafeId(prKey(item))}`,
      ...ADDRESS_CANDIDATES,
    ]);
    await page.openChecks(
      item,
      document.getElementById(back ?? '') ?? undefined,
    );
    dropFromAddress();
    dropFromAddress('open');
  }

  async function openAddressedPullRequest(listed: PullRequestItem[]) {
    const wanted = addressed;
    if (!wanted) return;
    addressed = null;
    const onBoard = listed.find((p) => sameAddress(wanted, p));
    if (onBoard) {
      if (addressedChecks) return openAddressedChecks(onBoard);
      dropFromAddress();
      page.openBoard(
        onBoard,
        addressFocus(onBoard),
        drawnFallback(ADDRESS_CANDIDATES),
      );
      return;
    }
    const looked = await lookUpPullRequest(wanted);
    if ('failed' in looked) {
      page.hidden.say(
        `Could not look up pull request ${wanted.repo} #${wanted.number}. Reload the page to try again.`,
      );
      return;
    }
    if ('found' in looked && addressedChecks)
      return openAddressedChecks(looked.found);
    dropFromAddress();
    if (!('found' in looked)) page.hidden.say(missingNote(wanted));
    else openPullRequestReadOnly(looked.found);
  }

  // ---- an issue named in the address (?issue=forge/owner/name/number) ----
  // A pull request's "Closes" pill links here. Once a real snapshot is in,
  // the pop-up opens on the issue when the board lists it. One that is not
  // listed (closed, hidden by a setting, a repo not tracked) gets a plain
  // note, never a blank pop-up.
  let addressedIssue = !page.pullsView ? parseIssueAddress(page.search) : null;

  function openAddressedIssue(listed: IssueItem[]) {
    const wanted = addressedIssue;
    if (!wanted) return;
    addressedIssue = null;
    dropFromAddress('issue');
    const found = findAddressedIssue(listed, wanted);
    if (found) {
      // No row was clicked, so point focus at the issue's own title; if
      // the filters hide that row, the title filter box is the way back in.
      openIssueDialog(
        found,
        `details-trigger-${domSafeId(prKey(found as PullRequestItem))}`,
        drawnFallback(POPUP_CANDIDATES),
      );
      return;
    }
    const note = document.getElementById('issue-address-note');
    if (!note) return;
    note.textContent = missingIssueNote(wanted);
    note.hidden = false;
  }

  function stateShown(closed: boolean, closeReasonSupported = false) {
    issueActions.closeReasons(closeReasonSupported);
    if (issueActions.forgeState(closed))
      page.dialog()?.setHeaderState(issueStateElement(closed));
  }

  // The board's pills know open pull requests only, and a closed issue is
  // not on the board at all. Its own details list what refers to it, merged
  // and closed pull requests included, so the band is drawn from them too.
  // For a listed issue the snapshot's pills stay as they are, with their
  // checks, and every poll redraws them around what the details found; an
  // item in both is drawn once, under the strongest relation. Only the
  // referring item's description is read, not the issue's comments. What
  // the issue itself refers to is only in the details (#4272).
  function referencesRead(
    references: References,
    shippedIn?: IssueDialogItem['shippedIn'],
  ) {
    const open = issueDialog;
    if (!open || !page.dialog()) return;
    const outgoing = outgoingRows(references);
    const found = incomingRows(references);
    const listed = listedIssue(open.forge, open.repo, open.number);
    // A listed issue's releases follow the snapshot, like its pills. One the
    // board does not list has only its details to say them (#8393).
    const item = {
      ...open.item,
      ...mergeRows(rowsOf(listed ?? open.item), found),
      ...(listed ? {} : { shippedIn: shippedIn ?? [] }),
    };
    const shipped = (i: IssueDialogItem) => JSON.stringify(i.shippedIn ?? []);
    const redraw = shipped(open.item) !== shipped(item);
    open.found = found;
    const shown = attributesSignature(item, outgoing);
    if (shown === open.shown) return;
    open.item = item;
    open.outgoing = outgoing;
    open.shown = shown;
    // The three rows were merged in: the labels are what they were, so the
    // chips stay and the band is brought up to date (#4328). The attributes
    // are drawn again only when the releases changed (#8393).
    const status = issueStatus(item, outgoing);
    page
      .dialog()
      ?.setAttributes(redraw ? status.attributes : undefined, status.related);
  }

  // The Related band of a merged or closed pull request the board doesn't
  // list, from what its details say it closes, references and mentions
  // (#4477): the rows an open pull request's band has, with the pills as the
  // issue's outgoing ones. What refers to it, its checks and its actions
  // stay out, since the board holds none of them.
  function foundRead(
    at: { repo: string; forge: string; number: number },
    references: References,
  ) {
    if (!page.dialog()) return;
    const out = outgoingRows(references);
    const key = prKey(at as PullRequestItem);
    const pills = (
      suffix: string,
      list: LinkedPullRequest[],
      relation: 'closes' | 'refs' | 'mentions',
    ) =>
      linkedFold(
        `${key}:found${suffix}`,
        at.repo,
        withBoardState(list),
        page.linkedCi,
        (linked) =>
          followReference(
            { ...linked, url: linked.url ?? '' },
            linkedPillId(key, linked),
          ),
        relation,
        'issue-outgoing',
        (forge, repo) => !trackedRepo(forge, repo),
      );
    page.dialog()?.setFoundRelated(
      relatedBandData('pull-request', out, {
        closes: pills('', out.closes, 'closes'),
        refs: pills(':refs', out.refs, 'refs'),
        mentions: pills(':mentions', out.mentions, 'mentions'),
      }),
    );
  }

  function pullRequestFound() {
    if (issueDialog) readOnlyPull = issueDialog.asPull;
    issueDialog = null;
    issueActions.dispose();
    page.dialog()?.setChrome({
      status: null,
      feedback: null,
      option: null,
      actions: [],
    });
  }

  // A pull request's dialog opened from the board's row.
  function boardOpened(triggerId: string) {
    dialogOpens++;
    endChainUnlessSwap(triggerId);
    readOnlyPull = null;
  }

  // The dialog closed: what was to happen after it, and nothing left of it.
  function closed() {
    const next = afterDetailsClosed;
    afterDetailsClosed = null;
    if (next) setTimeout(next, 0);
    issueDialog = null;
    readOnlyPull = null;
    issueActions.dispose();
  }

  return {
    boardOpened,
    closed,
    destroy: () => popups.destroy(),
    followIssueDialog,
    followReadOnlyPull,
    followIssueFromDialog,
    followReference,
    trackedRepo,
    openIssueDialog,
    openPullRequestReadOnly,
    openClosingIssue,
    openLinkedPullRequest,
    milestoneOpens,
    // Opens what the address names, once a real snapshot is in.
    openAddressed: (pulls: PullRequestItem[]) =>
      void openAddressedPullRequest(pulls),
    openAddressedIssue,
    warm,
    relatedBand,
    stateShown,
    referencesRead,
    foundRead,
    pullRequestFound,
    escape: () => issueActions.escape() || page.escapeBoard(),
  };
}
