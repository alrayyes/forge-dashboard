// A Dependabot pull request whose actions carry the forge-wide block (#5241).
//
// The server sets `dependabot_unavailable` on the Dependabot actions of every
// pull request of a forge whose credential can't send commands. Screens with
// no pull request of their own (the repositories settings) read it from any
// row of the forge, so a spec mocks one.
export const dependabotBlockedPR = (forge: string, message: string) => ({
  forge,
  repo: 'owner/blocked-source',
  number: 1,
  title: 'Bump a dependency',
  url: 'https://example.com/pull/1',
  author: 'dependabot[bot]',
  draft: false,
  ci: 'success',
  labels: [],
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
  mergeStatus: 'blocked',
  behind: true,
  allowedActions: [
    {
      action: 'dependabot_rebase',
      blocked: { code: 'dependabot_unavailable', message },
    },
    {
      action: 'dependabot_recreate',
      blocked: { code: 'dependabot_unavailable', message },
    },
    { action: 'close' },
  ],
});
