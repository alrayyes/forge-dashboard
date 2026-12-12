// What a board puts in its list: the parts the rows feature builds, handed to
// the pull request list or the issue list (#6976).

import type { ClosingIssue } from '#lib/closing-issues.js';
import type { IssueItem, PullRequestItem } from '#lib/data/wire.js';
import type { LinkedPullRequest } from '#lib/linked-pull-requests.js';
import type { IssuePart } from './issue-list.svelte.js';
import type { ListEntry } from './list-layout.js';
import type { RowLayout } from './place-notes.js';
import type { PullPart } from './pull-list.svelte.js';
import type { createRowParts } from './row-parts.js';

export type BoardItem = PullRequestItem | IssueItem;
export type Part =
  | ListEntry<BoardItem>
  | {
      kind: 'heading';
      heading: Extract<IssuePart<never>, { kind: 'heading' }>['heading'];
    };

export type BoardLists = ReturnType<typeof createRowParts> & {
  pullList:
    | {
        draw: (parts: PullPart<ClosingIssue>[], layout: RowLayout) => void;
      }
    | undefined;
  issueList:
    | { draw: (parts: IssuePart<LinkedPullRequest>[]) => void }
    | undefined;
  layout: () => RowLayout;
};

export function createBoardDraw(lists: BoardLists) {
  function drawPulls(parts: Part[]) {
    const part = (item: BoardItem) => lists.pullPart(item as PullRequestItem);
    lists.pullList?.draw(
      parts.map((p) => {
        if (p.kind === 'heading') return p;
        if (p.kind === 'single') return { kind: 'row', ...part(p.item) };
        return {
          kind: 'stack',
          members: p.members.map(({ item, depth, matched }) => ({
            ...part(item),
            depth,
            matched,
          })),
        };
      }),
      lists.layout(),
    );
  }

  // Issues don't stack.
  function drawIssues(parts: Part[]) {
    const part = (item: BoardItem) => lists.issuePart(item as IssueItem);
    lists.issueList?.draw(
      parts.map((p) =>
        p.kind === 'heading'
          ? p
          : part(p.kind === 'single' ? p.item : p.members[0].item),
      ),
    );
  }

  return { drawPulls, drawIssues };
}
