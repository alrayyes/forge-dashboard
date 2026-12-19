import { expect, test, vi } from 'vitest';
import type { IssueItem, PullRequestItem } from '#lib/data/wire.js';
import { createRowParts } from './row-parts.js';

// The "+N" on a row opens the item's dialog at its Related band (#5888): the
// row hands its pop-up the flag that says so. Every other input of the page is
// a stand-in that answers nothing, since only the two open calls are pinned.

const nothing: unknown = new Proxy(() => null, {
  get: () => nothing,
  apply: () => null,
});

function parts() {
  const openDetailsDialog = vi.fn();
  const openIssueDialog = vi.fn();
  const page = new Proxy(
    { openDetailsDialog, openIssueDialog, view: () => 'pulls' },
    {
      get: (target, name) =>
        (target as Record<string, unknown>)[name as string] ?? nothing,
    },
  );
  return {
    openDetailsDialog,
    openIssueDialog,
    parts: createRowParts(
      page as unknown as Parameters<typeof createRowParts>[0],
    ),
  };
}

const pr = {
  forge: 'github',
  repo: 'a/b',
  number: 4,
  closesIssues: [],
  refsIssues: [],
} as unknown as PullRequestItem;
const issue = {
  forge: 'github',
  repo: 'a/b',
  number: 9,
  linkedPullRequests: [],
  referencedByPullRequests: [],
} as unknown as IssueItem;

test("a pull request row's +N opens its dialog at the Related band", () => {
  const { parts: p, openDetailsDialog } = parts();
  p.pullPart(pr).row.onOpenRelated?.('x');
  expect(openDetailsDialog).toHaveBeenCalledWith(pr, 'x', '', false, true);
});

test("an issue row's +N opens its dialog at the Related band", () => {
  const { parts: p, openIssueDialog } = parts();
  const part = p.issuePart(issue);
  if (part.kind !== 'row') throw new Error('expected a row');
  part.row.onOpenRelated?.('x');
  expect(openIssueDialog).toHaveBeenCalledWith(issue, 'x', '', true);
});
