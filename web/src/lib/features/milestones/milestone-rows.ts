import { domSafeId, prKey } from '../../data/pull-key.js';
import {
  type LinkedPullRequest,
  linkedRow,
} from '../../linked-pull-requests.js';
import type {
  MilestoneIssue,
  MilestoneIssuesReply,
  MilestoneState,
} from '../../milestone-issues.js';
import type { LinkPillModel } from '../../ui/pill-model.js';
import { milestoneCiPill } from './milestone-ci.js';

// What the milestone dialog's rows are drawn from: the key of a row, the
// issues of a group, the pull requests an issue's `linked` keys point at, and
// the pill of the pull request that closed one.

/** The key a pull request list uses for the same issue. */
export const rowKeyOf = (
  item: Pick<MilestoneIssue, 'forge' | 'repo' | 'number'>,
) => prKey(item);

/** The issues in one group, in the order they came. */
export const groupOf = (items: MilestoneIssue[], state: MilestoneState) =>
  items.filter((item) => item.state === state);

/** Being worked on: open, with an open pull request that closes or references
 * it. A pull request that only mentions it doesn't count. */
export const inProgress = (item: Pick<MilestoneIssue, 'state' | 'linked'>) =>
  item.state === 'open' &&
  (item.linked ?? []).some((link) => link.relation !== 'mentions');

export type LinkedByRelation = {
  closes: LinkedPullRequest[];
  refs: LinkedPullRequest[];
  mentions: LinkedPullRequest[];
};

/** An issue's linked pull requests, found in the reply's map, by relation. */
export function linkedFor(
  item: Pick<MilestoneIssue, 'linked'>,
  pullRequests: MilestoneIssuesReply['pullRequests'],
): LinkedByRelation {
  const out: LinkedByRelation = { closes: [], refs: [], mentions: [] };
  for (const link of item.linked ?? []) {
    const found = pullRequests[link.key] as LinkedPullRequest | undefined;
    if (!found) continue;
    if (link.relation === 'closes') out.closes.push(found);
    else if (link.relation === 'references') out.refs.push(found);
    else out.mentions.push(found);
  }
  return out;
}

/**
 * The pill under a closed issue: "Closed by #30", a link to the forge in a new
 * tab, with no pipeline. The server does not say whether the pull request
 * merged, so the pill does not either.
 */
export function closedByPill(
  closedBy: NonNullable<MilestoneIssue['closedBy']>,
  issueRepo: string,
): LinkPillModel {
  const same = closedBy.repo.toLowerCase() === issueRepo.toLowerCase();
  const number = `#${closedBy.number}`;
  const where = same ? number : `${closedBy.repo}${number}`;
  return {
    href: closedBy.url,
    newTab: true,
    kind: 'pullRequest',
    className: 'linked-pr',
    name: `Closed by ${where}, pull request`,
    tipped: false,
    word: 'Closed by',
    ...(same
      ? { text: ` ${number}` }
      : {
          text: ' ',
          repoRef: { repo: closedBy.repo, number },
        }),
  };
}

/** What a row asks of the page that owns the pop-ups. */
export type MilestoneHandlers = {
  openIssue: (item: MilestoneIssue, triggerId: string) => void;
  openLinked: (pr: LinkedPullRequest, triggerId: string) => void;
};

/** The attribute a dialog row's key goes in, so the page's own rows (which
 * hold `data-issue-key`) never match it. */
export const MILESTONE_KEY_ATTR = 'data-milestone-issue-key';

/**
 * One issue as a row of the Issues overview, minus the milestone chip. An open
 * row keeps its pipeline pills; a closed one says Closed and names the pull
 * request that closed it.
 */
export function milestonePart(
  item: MilestoneIssue,
  pullRequests: MilestoneIssuesReply['pullRequests'],
  fields: { forge: boolean; repo: boolean },
  handlers: MilestoneHandlers,
) {
  const key = rowKeyOf(item);
  const closed = item.state === 'closed';
  const linked = linkedFor(item, pullRequests);
  const owned = `ms:${key}`;
  const ci = closed ? () => null : milestoneCiPill;
  const row = {
    rowKey: key,
    keyAttr: MILESTONE_KEY_ATTR,
    item: item as never,
    fields: {
      forge: fields.forge,
      repo: fields.repo,
      logo: fields.repo,
      author: true,
      milestone: false,
    },
    logoUrl: undefined,
    // Not the page row's ids: the same issue may be listed behind the dialog.
    triggerId: `milestone-trigger-${domSafeId(key)}`,
    onOpen: (triggerId: string) => handlers.openIssue(item, triggerId),
    detailsRef: {
      forge: item.forge,
      repo: item.repo,
      subject: 'issue' as const,
      number: item.number,
    },
    closed,
    state: closed
      ? ('closed' as const)
      : inProgress(item)
        ? ('progress' as const)
        : ('open' as const),
    closedBy:
      closed && item.closedBy
        ? closedByPill(item.closedBy, item.repo)
        : undefined,
    pills: closed
      ? []
      : [
          linkedRow(owned, item.repo, linked.closes, ci),
          linkedRow(`${owned}:refs`, item.repo, linked.refs, ci, 'refs'),
          linkedRow(
            `${owned}:mentions`,
            item.repo,
            linked.mentions,
            ci,
            'mentions',
          ),
        ],
    onOpenLinked: (pr: LinkedPullRequest, triggerId: string) =>
      handlers.openLinked(pr, triggerId),
  };
  return { kind: 'row' as const, row };
}
