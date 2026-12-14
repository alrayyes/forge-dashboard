// The end-user docs Help ships, in the order it lists them. Each slug is a file
// in docs/. Only docs listed here are built into the app (vite.config.ts), and
// scripts/check-help-docs.ts fails on a file under docs/ that is neither here
// nor in NOT_IN_HELP, so a new doc needs a decision. Plain data: the Vite
// config and the check script read it too. #6852
export interface UserDoc {
  slug: string;
  title: string;
  description: string;
}

export const USER_DOCS: readonly UserDoc[] = [
  {
    slug: 'accounts',
    title: 'Accounts',
    description: 'Signing in, API tokens, and connecting GitHub and Forgejo.',
  },
  {
    slug: 'github-app',
    title: 'Set up a GitHub App',
    description: 'Give the dashboard a GitHub App of its own, step by step.',
  },
  {
    slug: 'webhooks',
    title: 'Webhooks',
    description: 'How forges tell the dashboard that something changed.',
  },
  {
    slug: 'main-branches',
    title: 'Main branches',
    description: 'The CI status of every default branch, and its advisories.',
  },
  {
    slug: 'pull-request-pages',
    title: 'Pull request pages',
    description: 'What a row and its pop-up show, and how to find one.',
  },
  {
    slug: 'pull-request-actions',
    title: 'Pull request actions',
    description: 'Which actions a row offers, and why one is blocked.',
  },
  {
    slug: 'how-merge-is-held-back',
    title: 'How Merge is held back',
    description: 'What armed, waiting and stopped mean.',
  },
  {
    slug: 'issues',
    title: 'Issues',
    description: 'Open issues, milestones and the pull requests behind them.',
  },
  {
    slug: 'live-updates',
    title: 'Live updates and filters',
    description: 'When the board changes, and how filters are remembered.',
  },
  {
    slug: 'rate-limits',
    title: 'Rate limits',
    description: 'Why a forge says no for a while, and what you can change.',
  },
  {
    slug: 'forge-differences',
    title: 'What works differently on each forge',
    description: 'The differences between GitHub and Forgejo that you notice.',
  },
];

// Everything else under docs/: a file, or a directory ending in "/". These are
// for people who run or work on the dashboard, and none of it is shipped.
export const NOT_IN_HELP: readonly string[] = [
  'adr/',
  'api/',
  'design/',
  'e2e-audit/',
  'ui-audit-2026-11/',
  'api.md',
  'changelog-page.md',
  'configuration.md',
  'deployment.md',
  'e2e-audit.md',
  'error-pages.md',
  'reports.md',
  'running.md',
  'storybook.md',
];

// Links from a shipped doc to a doc Help doesn't ship, which render as plain
// text. Temporary (#7438): each is reworded or dropped, then removed here.
export const ALLOWED_DEAD_LINKS: readonly string[] = [
  'accounts.md -> ../ARCHITECTURE.md',
  'accounts.md -> api.md',
  'accounts.md -> configuration.md',
  'accounts.md -> running.md',
  'github-app.md -> configuration.md',
  'webhooks.md -> configuration.md',
  'rate-limits.md -> configuration.md',
];
