import { anchor } from './anchor.ts';

// The heading of "Why can't I merge this?" for each reason the server names
// on Merge's block. A reason with no entry has no help to link to: the page
// says it in the status words already, or the status carries its own button.
const PAGE = 'why-cant-i-merge-this';
const HEADINGS: Readonly<Record<string, string>> = {
  blocked_by_forge: 'Blocked by the forge',
  ci_failing: 'Blocked, CI is failing',
  run_cancelled: 'Blocked, the only run was cancelled',
  draft: 'Draft pull request',
};

export interface HelpLink {
  href: string;
  label: string;
}

// Chosen from the server's stable reason, never from the message text.
export function mergeHelpLink(reason: string | undefined): HelpLink | null {
  const heading = reason ? HEADINGS[reason] : undefined;
  if (!heading) return null;
  return {
    href: `/help/${PAGE}#${anchor(heading)}`,
    label: `Help: ${heading}`,
  };
}
