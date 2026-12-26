// What the owner sets on GitHub when entering an app by hand (#5342), in the
// order of docs/set-the-github-app-permissions.md, which a test holds equal.
export type Permission = { name: string; level: string; use: string };

export const REPOSITORY_PERMISSIONS: readonly Permission[] = [
  {
    name: 'Contents',
    level: 'Read and write',
    use: 'commits, branches, releases, merging, deleting merged branches',
  },
  {
    name: 'Pull requests',
    level: 'Read and write',
    use: 'listing, editing, closing, updating the branch, auto-merge',
  },
  {
    name: 'Issues',
    level: 'Read and write',
    use: 'listing, closing, commenting, adding labels',
  },
  {
    name: 'Webhooks',
    level: 'Read and write',
    use: 'adding the instant-update webhook to each repository',
  },
  {
    name: 'Actions',
    level: 'Read and write',
    use: 'runs and logs, rerunning failed jobs, cancelling',
  },
  {
    name: 'Workflows',
    level: 'Read and write',
    use: 'optional: updating a branch that changes workflow files',
  },
  { name: 'Checks', level: 'Read-only', use: 'CI results' },
  {
    name: 'Commit statuses',
    level: 'Read-only',
    use: 'CI results reported as statuses',
  },
  {
    name: 'Administration',
    level: 'Read-only',
    use: 'reading branch protection rules',
  },
  {
    name: 'Dependabot alerts',
    level: 'Read-only',
    use: 'optional: showing security alerts',
  },
  {
    name: 'Secret scanning alerts',
    level: 'Read-only',
    use: 'optional: leaked secrets under Needs you',
  },
  {
    name: 'Repository security advisories',
    level: 'Read-only',
    use: 'optional: vulnerability reports under Needs you',
  },
  {
    name: 'Code scanning alerts',
    level: 'Read-only',
    use: 'optional: code scanning findings for the Security alerts',
  },
  {
    name: 'Deployments',
    level: 'Read and write',
    use: 'optional: the Deployed line (read is enough) and approving deployments',
  },
  {
    name: 'Metadata',
    level: 'Read-only',
    use: 'GitHub adds it: the repository list',
  },
];
