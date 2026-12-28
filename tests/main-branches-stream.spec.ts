import { expect } from '@playwright/test';
import { pushChecks, serveChecks } from './checks-feed-helper';
import { PIPELINE } from './ci-pill-name-helper';
import {
  closeStream,
  installFakeStream,
  pushStream,
} from './fake-stream-helper';
import { forgeHealth } from './forge-health-helper';
import { branchFields } from './nav-counts-helper';
import { test } from './server-fixture';

// The Main branches page takes its rows from the dashboard stream. The one
// read of /api/v1/main-branches draws the page first and stands in when the
// stream closes.

function page(subject: string, status: 'failed' | 'passed') {
  const failed = status === 'failed';
  return {
    generatedAt: new Date().toISOString(),
    counts: {
      failed: failed ? 1 : 0,
      passed: failed ? 0 : 1,
      running: 0,
      cancelled: 0,
      awaitingApproval: 0,
      none: 0,
      total: 1,
    },
    forges: [forgeHealth('github'), forgeHealth('forgejo')],
    branches: [
      {
        forge: 'github',
        fullName: 'acme/auth-service',
        url: 'https://example.com/acme/auth-service',
        branch: 'main',
        status,
        commit: {
          sha: 'd98f3c2',
          subject,
          author: 'sre-dev',
          committedAt: new Date(Date.now() - 1800_000).toISOString(),
        },
        failingJobs: failed ? ['test'] : [],
        finishedAt: null,
        durationSeconds: null,
        runUrl: 'https://example.com/acme/auth-service/actions/runs/1',
        checks: { passed: 0, running: 0, waiting: 0, failed: failed ? 1 : 0 },
        staleSince: null,
      },
    ],
  };
}

async function open(
  pageUnderTest: import('@playwright/test').Page,
  first: ReturnType<typeof page>,
) {
  const reads: string[] = [];
  let body = first;
  let gate: Promise<void> | null = null;
  await installFakeStream(pageUnderTest);
  await pageUnderTest.route('**/api/v1/main-branches', async (route) => {
    reads.push(route.request().url());
    await gate;
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(body),
    });
  });
  await pageUnderTest.goto('/');
  return {
    reads,
    answerWith: (next: ReturnType<typeof page>) => {
      body = next;
    },
    // Holds every read until the returned function is called.
    hold: () => {
      let release = () => {};
      gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      return release;
    },
  };
}

test.describe('main branches on the dashboard stream', () => {
  test('a stream message redraws a changed row with no read of its own', async ({
    page: browser,
  }) => {
    const { reads } = await open(browser, page('fix: before', 'failed'));
    await expect(browser.getByText('fix: before')).toBeVisible();

    await pushStream(browser, {
      ...branchFields(page('fix: after', 'passed')),
    });

    await expect(browser.getByText('fix: after')).toBeVisible();
    await expect(
      browser.getByTestId('main-branch-row').getByRole('button', PIPELINE),
    ).toContainText('Passed');
    expect(reads).toHaveLength(1);
  });

  // #5540: the chips count the rows as the live job lists leave them, not as
  // the last page of rows said.
  test('the chip counts follow a job list that changes a row', async ({
    page: browser,
  }) => {
    const run = (conclusion: string) => [
      {
        name: 'test',
        status: 'completed',
        conclusion,
        url: 'https://example.com/r/1',
      },
    ];
    await serveChecks(browser, ({ fullName }) =>
      run(fullName === 'acme/passing' ? 'success' : 'failure'),
    );
    const first = page('fix: before', 'failed');
    const [github] = first.branches;
    first.branches.push({
      ...github,
      forge: 'forgejo',
      fullName: 'infra/homelab',
    });
    // A passing row, so Failing is a choice and not what every row has (#8585).
    first.branches.push({
      ...page('fix: passing', 'passed').branches[0],
      fullName: 'acme/passing',
    });
    await open(browser, first);
    const chip = (group: string, name: RegExp) =>
      browser
        .getByRole('radiogroup', { name: group, exact: true })
        .getByRole('radio', { name });
    const rows = browser.getByTestId('main-branch-row');
    await chip('Status', /^Failing 2$/).click();
    await expect(rows).toHaveCount(2);
    await expect(chip('Forge', /^All$/)).toBeVisible();
    await expect(chip('Forge', /^Forgejo/)).toBeVisible();

    await pushChecks(
      browser,
      { kind: 'main_branch', forge: 'forgejo', fullName: 'infra/homelab' },
      run('success'),
    );

    await expect(rows).toHaveCount(1);
    await expect(chip('Status', /^Failing 1$/)).toBeVisible();
    await expect(chip('Status', /^Passing 2$/)).toBeVisible();
    // The one failing row is on GitHub, so it is shown in place of All.
    await expect(chip('Forge', /^GitHub/)).toHaveAttribute(
      'aria-checked',
      'true',
    );
    await expect(chip('Forge', /^Forgejo/)).toHaveAttribute(
      'data-no-match',
      'true',
    );
  });

  test('with the stream closed the page reads the rows once more', async ({
    page: browser,
  }) => {
    await serveChecks(browser, () => []);
    const { reads, answerWith } = await open(
      browser,
      page('fix: before', 'failed'),
    );
    await expect(browser.getByText('fix: before')).toBeVisible();

    answerWith(page('fix: from the read', 'failed'));
    await closeStream(browser);

    await expect(browser.getByText('fix: from the read')).toBeVisible();
    expect(reads).toHaveLength(2);
  });

  test('a late fallback read does not overwrite a newer stream row', async ({
    page: browser,
  }) => {
    const { reads, answerWith, hold } = await open(
      browser,
      page('fix: before', 'failed'),
    );
    await expect(browser.getByText('fix: before')).toBeVisible();

    answerWith(page('fix: stale read', 'failed'));
    const release = hold();
    await closeStream(browser);
    await expect.poll(() => reads.length).toBeGreaterThan(1);

    await pushStream(browser, {
      ...branchFields(page('fix: from the stream', 'passed')),
    });
    await expect(browser.getByText('fix: from the stream')).toBeVisible();
    release();

    await expect(browser.getByText('fix: from the stream')).toBeVisible();
    await expect(browser.getByText('fix: stale read')).toHaveCount(0);
  });
});
