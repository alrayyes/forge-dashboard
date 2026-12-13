import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, type Route } from '@playwright/test';
import { checkLinkName } from './check-link-name-helper';
import { type CheckRow, pushChecks, serveChecks } from './checks-feed-helper';
import { PIPELINE } from './ci-pill-name-helper';
import { pushStream } from './fake-stream-helper';
import { forgeHealth } from './forge-health-helper';
import { mainBranchesBody } from './main-branches-body-helper';
import { branchFields } from './nav-counts-helper';
import { test } from './server-fixture';
import { showEveryCheck } from './show-every-check';

// The Main branches pipeline panel draws the job lists the server sends on the
// dashboard stream. Whether the server sends one (only when the row's CI
// changed) is the Go tests' to prove; here a list arrives when a spec sends it.

type Counts = {
  passed: number;
  running: number;
  waiting: number;
  failed: number;
};

function branch(status: string, checks: Counts, forge = 'github') {
  return {
    forge,
    fullName: 'acme/auth-service',
    url: 'https://example.com/acme/auth-service',
    branch: 'main',
    status,
    commit: {
      sha: 'd98f3c2',
      subject: 'fix: change',
      author: 'sre-dev',
      committedAt: new Date(Date.now() - 1800_000).toISOString(),
    },
    failingJobs: [],
    finishedAt: null,
    durationSeconds: null,
    runUrl: 'https://example.com/acme/auth-service/actions/runs/1',
    checks,
    staleSince: null,
  };
}

const RUNNING = branch('running', {
  passed: 1,
  running: 1,
  waiting: 0,
  failed: 0,
});
const PASSED = branch('passed', {
  passed: 2,
  running: 0,
  waiting: 0,
  failed: 0,
});

const RUNNING_FORGEJO = branch(
  'running',
  { passed: 1, running: 1, waiting: 0, failed: 0 },
  'forgejo',
);
const PASSED_FORGEJO = branch(
  'passed',
  { passed: 2, running: 0, waiting: 0, failed: 0 },
  'forgejo',
);

const RUN = [
  {
    name: 'build',
    status: 'completed',
    conclusion: 'success',
    url: 'https://example.com/r/1',
  },
  { name: 'test', status: 'in_progress', url: 'https://example.com/r/2' },
];
const DONE = [
  {
    name: 'build',
    status: 'completed',
    conclusion: 'success',
    url: 'https://example.com/r/1',
  },
  {
    name: 'test',
    status: 'completed',
    conclusion: 'success',
    url: 'https://example.com/r/2',
  },
];

function snapshot(b: ReturnType<typeof branch>) {
  return mainBranchesBody({
    generatedAt: new Date().toISOString(),
    counts: {
      failed: 0,
      passed: b.status === 'passed' ? 1 : 0,
      running: b.status === 'running' ? 1 : 0,
      cancelled: 0,
      awaitingApproval: 0,
      none: 0,
      total: 1,
    },
    forges: [forgeHealth('github')],
    branches: [b],
  });
}

async function open(
  page: Page,
  first: ReturnType<typeof branch>,
  checks: unknown[],
  count = 2,
) {
  await showEveryCheck(page);
  const state = { row: first, checks, status: 200 };
  await page.clock.install();
  await serveChecks(page, () => state.checks as CheckRow[]);
  await page.route('**/api/v1/main-branches', (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(snapshot(state.row)),
    }),
  );
  await page.goto('/');
  await page.locator('.ci-slot').getByRole('button', PIPELINE).first().click();
  await expect(panel(page).getByRole('listitem')).toHaveCount(count);

  return state;
}

const panel = (page: Page) => page.getByRole('dialog', { name: /pipeline/i });
// The stream's next message, carrying the state as it now stands.
const poll = (page: Page, state: { row: ReturnType<typeof branch> }) =>
  pushStream(page, { ...branchFields(snapshot(state.row)) });

// A poll that finds the row's CI moved: the server also sends the new list, or
// why it has none.
async function update(
  page: Page,
  state: { row: ReturnType<typeof branch>; checks: unknown[]; status: number },
) {
  await poll(page, state);
  await pushChecks(
    page,
    {
      kind: 'main_branch',
      forge: state.row.forge,
      fullName: state.row.fullName,
    },
    state.status === 200
      ? (state.checks as CheckRow[])
      : { error: 'forge unreachable' },
  );
}

test.describe('main branches pipeline panel updates live', () => {
  // GitHub lists no external status beside check runs, so the footer is the
  // only link to one that failed the branch (#5077). A rerun moves the row on,
  // and the footer follows the runs again.
  test('a failed branch with no failed check keeps its link to the failure', async ({
    page,
  }) => {
    const external = 'https://ci.example.com/build/1';
    const failed = {
      ...branch('failed', { passed: 2, running: 0, waiting: 0, failed: 1 }),
      runUrl: external,
    };
    const run = (id: number) => `https://example.com/o/r/actions/runs/${id}`;
    const runs = [
      { ...DONE[0], url: `${run(5)}/job/1` },
      { ...DONE[1], url: `${run(9)}/job/2` },
    ];
    const state = await open(page, failed, runs);
    const link = panel(page).getByRole('link', { name: /^Open .*run on/ });
    await expect(link).toHaveAttribute('href', external);
    await expect(link).toHaveText('Open run on GitHub');

    state.row = RUNNING;
    state.checks = [
      { name: 'build', status: 'in_progress', url: `${run(5)}/job/1` },
      runs[1],
    ];
    await update(page, state);

    await expect(link).toHaveAttribute('href', run(5));
    await expect(link).toHaveText('Open latest running run on GitHub');
  });

  test('a check finishing changes its pill where it stands, announced once', async ({
    page,
  }) => {
    const state = await open(page, RUNNING, RUN);
    const items = panel(page).getByRole('listitem');
    const testRow = items.filter({ hasText: 'test' });
    await expect(testRow).toContainText('Running');

    state.row = PASSED;
    state.checks = DONE;
    await update(page, state);

    await expect(testRow).toContainText('Passed');
    await expect(items.filter({ hasText: 'build' })).toHaveCount(1);
    await expect(
      panel(page).getByText('Checks updated: test is now Passed.'),
    ).toBeAttached();
  });

  // A list that arrives before the poll that carries the row's new status: the
  // row's pill and the status chips read the list the panel shows, not the last
  // refresh.
  test('the row and the chips follow the panel before the poll catches up', async ({
    page,
  }) => {
    const state = await open(page, RUNNING, RUN);
    const row = page.getByTestId('main-branch-row');
    await expect(row).toHaveAttribute('data-status', 'running');

    state.checks = DONE;
    await pushChecks(
      page,
      {
        kind: 'main_branch',
        forge: state.row.forge,
        fullName: state.row.fullName,
      },
      DONE as CheckRow[],
    );

    await expect(row).toHaveAttribute('data-status', 'passed');
    await expect(
      page
        .locator('.filter-pill', { hasText: 'Passing' })
        .locator('.filter-pill-count'),
    ).toHaveText('1');
  });

  test('a redraw keeps focus on the same check when an earlier one is gone', async ({
    page,
  }) => {
    const three = [
      { name: 'lint', status: 'in_progress', url: 'https://example.com/r/0' },
      {
        name: 'build',
        status: 'completed',
        conclusion: 'success',
        url: 'https://example.com/r/1',
      },
      { name: 'test', status: 'in_progress', url: 'https://example.com/r/2' },
    ];
    const state = await open(page, RUNNING_FORGEJO, three, 3);
    await panel(page)
      .getByRole('link', { name: checkLinkName('Open check page', 'test') })
      .focus();

    state.row = PASSED_FORGEJO;
    state.checks = DONE;
    await update(page, state);

    await expect(panel(page).getByRole('listitem')).toHaveCount(2);
    await expect(
      panel(page).getByRole('link', {
        name: checkLinkName('Open check page', 'test'),
      }),
    ).toBeFocused();
  });

  test('a redraw moves focus to the close button when its check is gone', async ({
    page,
  }) => {
    const state = await open(page, RUNNING_FORGEJO, RUN);
    await panel(page)
      .getByRole('link', { name: checkLinkName('Open check page', 'test') })
      .focus();

    state.row = PASSED_FORGEJO;
    state.checks = [
      {
        name: 'build',
        status: 'completed',
        conclusion: 'failure',
        url: 'https://example.com/r/1',
      },
    ];
    await update(page, state);

    await expect(panel(page).getByRole('listitem')).toHaveCount(1);
    await expect(
      panel(page).getByRole('button', { name: /close/i }),
    ).toBeFocused();
  });

  test('closing the panel after the row redrew its pill returns focus to the pill', async ({
    page,
  }) => {
    const state = await open(page, RUNNING, RUN);
    state.row = PASSED;
    state.checks = DONE;
    await update(page, state);
    await expect(panel(page).getByRole('listitem').nth(1)).toContainText(
      'Passed',
    );

    await panel(page).getByRole('button', { name: /close/i }).click();

    await expect(
      page.locator('.ci-slot').getByRole('button', { name: /^Passed/ }),
    ).toBeFocused();
  });

  test('a poll that changes the row between press and release still opens the panel', async ({
    page,
  }) => {
    const state = await open(page, RUNNING, RUN);
    await panel(page).getByRole('button', { name: /close/i }).click();
    await expect(panel(page)).toBeHidden();

    const pill = page.locator('.ci-slot').getByRole('button', PIPELINE).first();
    const box = (await pill.boundingBox())!;
    // On the leading word, which the poll replaces. A count change keeps the
    // status, so nothing on the page moves out from under the pointer.
    await page.mouse.move(box.x + 6, box.y + box.height / 2);
    await page.mouse.down();
    state.row = branch('running', {
      passed: 2,
      running: 1,
      waiting: 0,
      failed: 0,
    });
    // The row is watched on the stream, so a poll that moves its CI comes with
    // the new list, as the server sends it.
    state.checks = [
      DONE[0],
      { ...DONE[0], name: 'lint', url: 'https://example.com/r/3' },
      RUN[1],
    ];
    await update(page, state);
    await expect(
      page.locator('.ci-slot').getByRole('button', PIPELINE).first(),
    ).toContainText('2');
    await page.mouse.up();

    await expect(panel(page)).toBeVisible();
  });

  test('a poll redraws the pill in place, whether or not the row changed', async ({
    page,
  }) => {
    const state = await open(page, RUNNING, RUN);
    const handle = await page
      .locator('.ci-slot')
      .getByRole('button', PIPELINE)
      .first()
      .elementHandle();

    await poll(page, state);
    expect(await handle!.evaluate((n) => n.isConnected)).toBe(true);

    state.row = PASSED;
    state.checks = DONE;
    await update(page, state);
    await expect(
      page.locator('.ci-slot').getByRole('button', { name: /^Passed/ }),
    ).toBeVisible();
    // The same button now says Passed: it was redrawn in place, not replaced.
    expect(await handle!.evaluate((n) => n.isConnected)).toBe(true);
    expect(await handle!.evaluate((n) => n.textContent)).toContain('Passed');
  });

  test('a pill with keyboard focus keeps it when a poll redraws it', async ({
    page,
  }) => {
    const state = await open(page, RUNNING, RUN);
    await panel(page).getByRole('button', { name: /close/i }).click();
    const pill = page.locator('.ci-slot').getByRole('button', PIPELINE).first();
    await pill.focus();
    await expect(pill).toBeFocused();

    state.row = PASSED;
    state.checks = DONE;
    await update(page, state);

    await expect(
      page.locator('.ci-slot').getByRole('button', { name: /^Passed/ }),
    ).toBeFocused();
  });

  test('a failed live read says so and the next list replaces it', async ({
    page,
  }) => {
    const state = await open(page, RUNNING, RUN);
    state.status = 500;
    state.row = PASSED;
    await update(page, state);
    await expect(
      panel(page).getByText(
        "Couldn't refresh these checks. They may be out of date.",
      ),
    ).toBeVisible();

    state.status = 200;
    state.checks = DONE;
    await update(page, state);
    await expect(panel(page).getByRole('listitem').nth(1)).toContainText(
      'Passed',
    );
  });

  test(`has no axe violations after a live update, light and dark at every width`, async ({
    page,
  }) => {
    for (const scheme of ['light', 'dark'] as const) {
      for (const width of [390, 1280]) {
        await test.step(`${scheme} ${width}px`, async () => {
          await page.setViewportSize({ width, height: 800 });

          await page.emulateMedia({ colorScheme: scheme });

          const state = await open(page, RUNNING, RUN);

          state.row = PASSED;

          state.checks = DONE;

          await update(page, state);

          await expect(panel(page).getByRole('listitem').nth(1)).toContainText(
            'Passed',
          );

          const results = await new AxeBuilder({ page })
            .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
            .analyze();

          expect(results.violations).toEqual([]);
        });
      }
    }
  });
});

// The branch panel is the pull request board's dialog, so what a check carries
// is drawn the same way on both.
test.describe('main branches pipeline panel draws what a check carries', () => {
  test('a held check offers Approve on GitHub', async ({ page }) => {
    await open(
      page,
      RUNNING,
      [
        {
          name: 'deploy',
          status: 'waiting',
          url: 'https://example.com/r/9',
        },
      ],
      1,
    );

    await expect(
      panel(page).getByRole('link', {
        name: checkLinkName('Approve on GitHub', 'deploy'),
      }),
    ).toBeVisible();
  });

  test('a required failure comes first in its group and is flagged as blocking', async ({
    page,
  }) => {
    await open(
      page,
      RUNNING,
      [
        {
          name: 'lint',
          status: 'completed',
          conclusion: 'failure',
          url: 'https://example.com/r/1',
          required: false,
        },
        {
          name: 'test',
          status: 'completed',
          conclusion: 'failure',
          url: 'https://example.com/r/2',
          required: true,
        },
      ],
      2,
    );

    await expect(
      panel(page).getByRole('heading', { name: 'Needs attention (2)' }),
    ).toBeVisible();
    await expect(panel(page).getByText('Blocking')).toHaveCount(1);
    await expect(panel(page).getByRole('listitem').first()).toContainText(
      'test',
    );
  });
});
