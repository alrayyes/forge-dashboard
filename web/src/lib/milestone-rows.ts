import { prKey } from './data/pull-key.js';
import type { LinkedPullRequest } from './linked-pull-requests.js';
import type {
  MilestoneIssue,
  MilestoneIssuesReply,
  MilestoneState,
} from './milestone-issues.js';
import type { LinkPillModel } from './ui/pill-model.js';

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
    className: 'linked-pr',
    name: `Closed by pull request ${where}`,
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
