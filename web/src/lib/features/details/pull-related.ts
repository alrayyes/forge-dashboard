// The Related band of a pull request's dialog: the tickets it closes,
// references and mentions sit here and not in the header (#4220). Moved out of
// the dashboard (#6994).
import { type ClosingIssue, closingFold } from '#lib/closing-issues.js';
import { prKey } from '#lib/data/pull-key.js';
import type { PullRequestItem } from '#lib/data/wire.js';
import { mentionFold } from '#lib/mentioned-issues.js';
import { type RelatedBandData, relatedBandData } from '#lib/related-band.js';
import { addressFocus } from './dialog-values.js';

export type PullRelatedPage = {
  trackedRepo: (forge: string, repo: string) => boolean;
  followIssueFromDialog: (item: PullRequestItem, issue: ClosingIssue) => void;
  warm: (ref: { forge: string; repo: string; number: number }) => void;
  followReference: (
    ref: {
      forge: string;
      repo: string;
      number: number;
      url: string;
      untracked: boolean;
    },
    triggerId: string,
  ) => boolean;
};

export function createPullRelated(page: PullRelatedPage) {
  return function relatedBand(
    item: PullRequestItem,
  ): RelatedBandData | undefined {
    const key = prKey(item);
    const follow = (issue: ClosingIssue) =>
      page.followIssueFromDialog(item, issue);
    const external = (repo: string) => !page.trackedRepo(item.forge, repo);
    return relatedBandData(
      'pull-request',
      {
        closes: item.closesIssues,
        refs: item.refsIssues,
        mentions: item.mentionsIssues,
      },
      {
        closes: closingFold(
          `${key}:dialog`,
          item.repo,
          item.closesIssues,
          follow,
          external,
        ),
        refs: closingFold(
          `${key}:dialog:refs`,
          item.repo,
          item.refsIssues,
          follow,
          external,
        ),
        mentions: mentionFold(
          `${key}:dialog`,
          item.repo,
          item.mentionsIssues,
          (issue) => page.followIssueFromDialog(item, issue),
          {
            repoTracked: (repo) => page.trackedRepo(item.forge, repo),
            warm: (issue) =>
              page.warm({
                forge: item.forge,
                repo: issue.repo,
                number: issue.number,
              }),
            open: (issue) =>
              page.followReference(
                {
                  forge: item.forge,
                  repo: issue.repo,
                  number: issue.number,
                  url: issue.url,
                  // A tracked repository's dialog opens at once and does its
                  // own read (#5089).
                  untracked: !page.trackedRepo(item.forge, issue.repo),
                },
                addressFocus(item),
              ),
          },
        ),
      },
    );
  };
}
