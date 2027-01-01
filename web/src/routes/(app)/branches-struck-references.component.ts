// #6151: a number whose item is closed or merged is struck through on Main
// branches rows, and its accessible name says so with the repository. One
// request carries the numbers of a page. Release history is
// routes/(app)/changelog/changelog-struck-references.component.ts.
// Moved from tests/struck-reference-numbers.spec.ts (#5931).
import table from '../../../../tests/generated/forge-capabilities.json';
import { mainBranchesBody } from '../../../../tests/main-branches-body-helper';
import {
  AxeBuilder,
  expect,
  type Page,
  type Route,
  test,
} from '../../lib/page/pipeline-run-output-harness';

// One forge's entry, as tests/forge-health-helper.ts builds it. That helper
// imports Playwright, which a component test can't load.
const forgeHealth = (
  forge: keyof typeof table.forges,
  over: Record<string, unknown> = {},
) => ({
  forge,
  reachable: true,
  repoCount: 1,
  capabilities: { ...table.forges[forge] },
  ...over,
});

const REPO = 'example-org/shop';

type Ask = { forge: string; repo: string; number: number };

// What the states endpoint answers: by number, `unknown` for the rest.
async function answerStates(
  page: Page,
  states: Record<number, string>,
  status = 200,
) {
  const bodies: { items: Ask[] }[] = [];
  await page.route('**/api/v1/references/states', (route: Route) => {
    const body = route.request().postDataJSON() as { items: Ask[] };
    bodies.push(body);
    // Like the server: one item out of range refuses the whole request.
    if (body.items.some((i) => i.number < 1 || i.number > 2147483647))
      return route.fulfill({
        status: 400,
        contentType: 'application/json',
        body: JSON.stringify({ error: 'bad item' }),
      });
    if (status !== 200)
      return route.fulfill({
        status,
        contentType: 'application/json',
        body: JSON.stringify({ error: 'no' }),
      });
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        items: body.items.map((i) => ({
          ...i,
          state: states[i.number] ?? 'unknown',
        })),
      }),
    });
  });
  return bodies;
}

const lineOf = (link: ReturnType<Page['locator']>) =>
  link.evaluate((el) => {
    const s = getComputedStyle(el);
    return { line: s.textDecorationLine, colour: s.color };
  });

async function axe(page: Page) {
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  expect(results.violations).toEqual([]);
}

const setTheme = (theme: string) =>
  document.documentElement.setAttribute('data-theme', theme);

test.describe('Main branches', () => {
  function row(fullName: string, subject: string) {
    return {
      forge: 'github',
      fullName,
      url: `https://example.com/${fullName}`,
      branch: 'main',
      status: 'passed',
      commit: {
        sha: 'd98f3c2',
        subject,
        author: 'sre-dev',
        committedAt: new Date(Date.now() - 30 * 60_000).toISOString(),
      },
      failingJobs: [],
      finishedAt: null,
      durationSeconds: null,
      runUrl: `https://example.com/${fullName}/actions/runs/1`,
      checks: {
        passed: 0,
        running: 0,
        waiting: 0,
        failed: 0,
        skipped: 0,
        unknown: 0,
      },
      latestRelease: null,
      staleSince: null,
    };
  }
  const BRANCHES = [
    row(REPO, 'feat: add a basket (#21)'),
    row('example-org/blog', 'fix: typo (#62)'),
    row('example-org/docs', 'chore: tidy (#21)'),
    row('example-org/none', 'chore: no number'),
    row('example-org/huge', 'fix: odd (#99999999999)'),
  ];

  async function open(page: Page) {
    await page.route('**/api/v1/forge-notifications*', (route: Route) =>
      route.fulfill({ json: { forgejo: 'off', notifications: [] } }),
    );
    await page.route('**/api/v1/main-branches', (route: Route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(
          mainBranchesBody({
            forges: [forgeHealth('github'), forgeHealth('forgejo')],
            generatedAt: new Date().toISOString(),
            counts: {
              failed: 0,
              passed: BRANCHES.length,
              running: 0,
              cancelled: 0,
              awaitingApproval: 0,
              none: 0,
              total: BRANCHES.length,
            },
            branches: BRANCHES,
          }),
        ),
      }),
    );
    await page.goto('/');
    await expect(page.locator('[data-testid="main-branch-row"]')).toHaveCount(
      BRANCHES.length,
    );
  }
  const refIn = (page: Page, repo: string) =>
    page.locator(`a.mb-ref[data-ref-repo="${repo}"]`);

  test('a done number is struck, named with its state and repository, from one request', async ({
    page,
  }) => {
    const bodies = await answerStates(page, { 21: 'merged' });
    await open(page);
    await expect(refIn(page, REPO)).toHaveClass(/ref-struck/);

    expect(bodies).toHaveLength(1);
    expect(bodies[0].items).toHaveLength(3);
    // #7664: the out-of-range number in another row is never sent, so it
    // does not blank the rest.
    expect(bodies[0].items.map((i) => i.number)).not.toContain(99999999999);
    await expect(refIn(page, REPO)).toHaveAccessibleName(
      `#21, merged, in ${REPO}, open details`,
    );
    expect((await lineOf(refIn(page, REPO))).line).toBe(
      'underline line-through',
    );
    const plain = refIn(page, 'example-org/blog');
    await expect(plain).not.toHaveClass(/ref-struck/);
    await expect(plain).toHaveAccessibleName(
      '#62 in example-org/blog, open details',
    );
  });

  test('a failed request leaves every number plain', async ({ page }) => {
    await answerStates(page, {}, 500);
    await open(page);
    await expect(refIn(page, REPO)).toBeVisible();
    await expect(page.locator('a.mb-ref.ref-struck')).toHaveCount(0);
  });

  for (const theme of ['light', 'dark']) {
    test(`a struck number is readable and axe passes in ${theme}`, async ({
      page,
    }) => {
      await answerStates(page, { 21: 'merged', 62: 'closed' });
      setTheme(theme);
      await open(page);
      await expect(refIn(page, REPO)).toHaveClass(/ref-struck/);
      await axe(page);
    });
  }
});
