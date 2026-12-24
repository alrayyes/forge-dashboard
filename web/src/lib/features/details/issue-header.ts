import { prKey } from '#lib/data/pull-key.js';
import type { IssueDialogItem } from '#lib/data/wire.js';
import type { OutgoingRows } from '#lib/issue-references.js';
import {
  type LinkedPullRequest,
  linkedFold,
  linkedPillId,
  withBoardState,
} from '#lib/linked-pull-requests.js';
import type { DetailsStatus } from '#lib/PullRequestDetailsDialog.svelte';
import { relatedBandData } from '#lib/related-band.js';
import { shippedModel } from '#lib/shipped-in.js';
import { labelChips } from '#lib/ui/attr-chip-model.js';
import { el } from '#lib/ui/dom.js';
import type { createHeaderParts } from '#lib/ui/drawn-parts.js';
import { popUpMilestone } from './milestone-chip.js';

export type IssueHeaderPage = {
  headerParts: ReturnType<typeof createHeaderParts>;
  linkedCi: Parameters<typeof linkedFold>[3];
  popUpOpens: Parameters<typeof popUpMilestone>[1];
  trackedRepo: (forge: string, repo: string) => boolean;
  followReference: (
    linked: LinkedPullRequest & { url: string },
    triggerId: string,
  ) => void;
  followLinkedFromDialog: (
    item: IssueDialogItem,
    linked: LinkedPullRequest,
  ) => void;
};

// The issue dialog's header: its state chip, and its labels and Related band
// (#6975).
export function createIssueHeader(page: IssueHeaderPage) {
  const {
    headerParts,
    linkedCi,
    popUpOpens,
    trackedRepo,
    followReference,
    followLinkedFromDialog,
  } = page;
  // The issue header: open when a listed issue's dialog opens (the board
  // lists open issues only), until the dialog's own details say otherwise,
  // empty for an unlisted one until they answer, and its
  // labels as the pull request header shows them.
  function issueStateElement(closed: boolean): HTMLElement {
    const state = el('div', 'details-state');
    state.setAttribute('role', 'group');
    state.setAttribute('aria-label', 'Status');
    headerParts.drawChips(state, [{ label: closed ? 'Closed' : 'Open' }]);
    return state;
  }

  function issueStatus(
    item: IssueDialogItem,
    outgoing: OutgoingRows,
  ): Omit<DetailsStatus, 'state'> {
    const attributes = headerParts.cluster(
      'Labels',
      labelChips(item.labels),
      popUpMilestone(item, popUpOpens),
      shippedModel(item.shippedIn, { forge: item.forge, repo: item.repo }),
    );
    // The pull requests that close, reference or mention it sit in the
    // Related band. Links, so a modified click still opens the page in a new
    // tab, but a plain click swaps this dialog for the pull request's.
    const pills = (
      key: string,
      list: LinkedPullRequest[] | undefined,
      relation: 'closes' | 'refs' | 'mentions',
      side: 'issue' | 'issue-outgoing' = 'issue',
    ) =>
      linkedFold(
        `${prKey(item)}${key}`,
        item.repo,
        withBoardState(list),
        linkedCi,
        (linked) =>
          linked.kind === 'issue'
            ? followReference(
                { ...linked, url: linked.url ?? '' },
                linkedPillId(prKey(item), linked),
              )
            : followLinkedFromDialog(item, linked),
        relation,
        side,
        (forge, repo) => !trackedRepo(forge, repo),
      );
    const related = relatedBandData(
      'issue',
      {
        closes: item.linkedPullRequests,
        refs: item.referencedByPullRequests,
        mentions: item.mentionedByPullRequests,
      },
      {
        closes: pills(':dialog', item.linkedPullRequests, 'closes'),
        refs: pills(':dialog:refs', item.referencedByPullRequests, 'refs'),
        mentions: pills(
          ':dialog:mentions',
          item.mentionedByPullRequests,
          'mentions',
        ),
      },
      {
        lists: outgoing,
        folds: {
          closes: pills(
            ':dialog:out',
            outgoing.closes,
            'closes',
            'issue-outgoing',
          ),
          refs: pills(
            ':dialog:out:refs',
            outgoing.refs,
            'refs',
            'issue-outgoing',
          ),
          mentions: pills(
            ':dialog:out:mentions',
            outgoing.mentions,
            'mentions',
            'issue-outgoing',
          ),
        },
      },
    );
    return { attributes, related };
  }

  return { issueStateElement, issueStatus };
}
