import type { Schema } from '#lib/data/api.js';

type IssueLink = Schema<'IssueLink'>;

/** "3 of 7 done", the line above the progress bar. */
export function progressText(p: { done: number; total: number }): string {
  return `${p.done} of ${p.total} done`;
}

/** #61 in the dialog's own repository, owner/repo#12 from another. */
export function issueRef(link: IssueLink, repo: string): string {
  return link.repo === repo ? `#${link.number}` : `${link.repo}#${link.number}`;
}

/** Open sub-issues are listed; finished ones sit behind the fold. */
export function splitSubIssues(links: readonly IssueLink[]): {
  open: IssueLink[];
  done: IssueLink[];
} {
  return {
    open: links.filter((l) => l.state === 'open'),
    done: links.filter((l) => l.state !== 'open'),
  };
}

/** What the fold button does when pressed. */
export function foldLabel(done: number, expanded: boolean): string {
  return `${expanded ? 'Hide' : 'Show'} ${done} done`;
}
