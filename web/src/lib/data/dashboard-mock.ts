// The parts of a mocked dashboard that component tests share.
import { dashboardBody as partialDashboard } from '../../../../tests/dashboard-body-helper';
import table from '../../../../tests/generated/forge-capabilities.json';
import { fullDashboard } from './pull-dashboard-fixture';

// One forge's entry, as tests/forge-health-helper.ts builds it. That helper
// imports Playwright, which a component test can't load.
export const forgeHealth = (
  forge: keyof typeof table.forges,
  over: Record<string, unknown> = {},
) => ({
  forge,
  reachable: true,
  repoCount: 1,
  capabilities: { ...table.forges[forge] },
  ...over,
});

// A whole dashboard body around what a test is about: api/openapi.yaml requires
// fields that none of these tests reads.
export const dashboardBody = (
  over: Record<string, unknown> & Parameters<typeof partialDashboard>[0],
) => {
  const body = { ...fullDashboard([]), ...partialDashboard(over) };
  const repos = body.repos as { fullName: string }[];
  return {
    ...body,
    repos: repos.map((repo) => ({
      url: `https://example.test/${repo.fullName}`,
      // Left out, the page reads it as no, which is what these tests meant.
      canManageWebhooks: false,
      ...repo,
    })),
  };
};
