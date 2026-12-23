import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, type Route } from '@playwright/test';
import { allowedActionsFor, statusFor } from './allowed-actions-stand-in';
import { pullRequestDetailsBody } from './details-body-helper';
import { forgeHealth } from './forge-health-helper';
import { fullDashboard } from './server-fields-helper';
import { test } from './server-fixture';

// A Releases row is drawn in the pull request row language: the forge's logo
// before the repo, the version as the tag link Main branches draws, no
// standing paragraph about being behind, and one height whatever the state,
// at the widths the design names (1280, 1920 and 390px).
// https://github.com/alrayyes/forge-dashboard/issues/5894

const minutesAgo = (n: number) =>
  new Date(Date.now() - n * 60_000).toISOString();

function release(number: number, repo: string, over: Record<string, unknown>) {
  const pr = {
    forge: 'github',
    repo,
    number,
    title: `chore(main): release 4.${number}.0`,
    url: `https://example.com/${repo}/pull/${number}`,
    author: 'sam-example',
    draft: false,
    ci: 'success',
    labels: [{ name: 'autorelease: pending', color: 'ededed' }],
    createdAt: minutesAgo(90),
    updatedAt: minutesAgo(20 + number),
    mergeStatus: 'mergeable',
    behind: false,
    ...over,
  };
  return {
    allowedActions: allowedActionsFor(pr as never),
    status: statusFor(pr as never),
    ...pr,
    // The release page lists only what the server marks a release.
    kind: 'release',
  };
}

const ROWS = [
  release(81, 'example-org/shop', {}),
  release(95, 'example-team/infra', {
    forge: 'forgejo',
    ci: 'pending',
  }),
  release(98, 'example-org/billing', { behind: true }),
  release(99, 'example-org/search', { ci: 'failure' }),
];

const AXE_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];

async function open(page: Page) {
  await page.route('**/api/v1/dashboard/stream*', (route: Route) =>
    route.abort(),
  );
  await page.route('**/api/v1/dashboard*', (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        ...fullDashboard(ROWS),
        forges: [forgeHealth('github'), forgeHealth('forgejo')],
      }),
    }),
  );
  await page.goto('/releases.html');
  await expect(page.locator('#pr-rows > .row')).toHaveCount(ROWS.length);
}

const rowOf = (page: Page, repo: string) =>
  page.locator('#pr-rows > .row', { hasText: repo });

test.describe('Releases rows in the pull request row language (#5894)', () => {
  test('each row leads with its forge logo, named for a screen reader, and shows the version as a tag link', async ({
    page,
  }) => {
    await open(page);

    const shop = rowOf(page, 'example-org/shop');
    await expect(shop.locator('.forge-mark-cell svg.forge-mark')).toBeVisible();
    await expect(shop.locator('.forge-mark-cell .sr-only')).toHaveText(
      'GitHub',
    );
    await expect(shop.locator('.forge-badge')).toHaveCount(0);
    const infra = rowOf(page, 'example-team/infra');
    await expect(
      infra.locator('.forge-mark-cell svg.forge-mark'),
    ).toHaveAttribute('data-mark', 'forgejo');

    const version = shop.getByRole('button', {
      name: 'Release v4.81.0, open details',
    });
    await expect(version).toHaveText('v4.81.0');
    await expect(version.locator('svg')).toBeVisible();
    // The version is a ref chip (#8252): the pill is the button, and the
    // tag inside it is underlined, as on the Branches page.
    await expect(version.locator('.ref-chip')).toBeVisible();
    await expect(version.locator('.ref-chip-text')).toHaveCSS(
      'text-decoration-line',
      'underline',
    );
    await expect(shop.locator('.title')).toHaveCSS(
      'text-decoration-line',
      'none',
    );
  });

  test('the version link opens the pull request details', async ({ page }) => {
    await page.route('**/api/v1/pull-requests/details*', (route: Route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(
          pullRequestDetailsBody({
            description: {
              text: 'The release.',
              format: 'markdown',
              truncated: false,
              edited: false,
              reactions: {
                thumbsUp: { count: 0, logins: [] },
                thumbsDown: { count: 0, logins: [] },
              },
            },
            comments: [],
            commentCount: 0,
            commentsTruncated: false,
            releaseNotes: null,
          }),
        ),
      }),
    );
    await open(page);

    await rowOf(page, 'example-org/shop')
      .getByRole('button', { name: /^Release v4\.81\.0/ })
      .click();

    await expect(
      page.getByRole('dialog', { name: /^Pull request details/ }),
    ).toBeVisible();
  });

  test('a behind release says so once, with no standing paragraph', async ({
    page,
  }) => {
    await open(page);

    const behind = rowOf(page, 'example-org/billing');
    await expect(behind.locator('.release-behind-note')).toHaveCount(0);
    await expect(behind.locator('.merge-pill.behind')).toHaveCount(1);
    await expect(behind).not.toContainText('Behind the base branch.');
  });

  for (const size of [
    { width: 1280, height: 900 },
    { width: 1920, height: 1000 },
    { width: 390, height: 844 },
  ]) {
    test(`keeps one row height across states, with no axe violations or overflow, at ${size.width}px`, async ({
      page,
    }) => {
      await page.setViewportSize(size);
      await open(page);
      const rows = await page.locator('#pr-rows > .row').evaluateAll((all) =>
        all.map((r) => ({
          height: r.getBoundingClientRect().height,
          behind: r.querySelector('.merge-pill.behind') !== null,
        })),
      );
      // Every row but the behind one keeps one height whatever the state.
      const others = rows.filter((r) => !r.behind).map((r) => r.height);
      expect(
        Math.max(...others) - Math.min(...others),
        `heights ${others.join(', ')}`,
      ).toBeLessThanOrEqual(2);
      // On a phone the Behind chip carries Update (#7280) and takes a line of
      // its own, so the behind release is at most that line (52px) taller.
      for (const r of rows.filter((x) => x.behind))
        expect(r.height - Math.min(...others)).toBeLessThanOrEqual(
          size.width === 390 ? 52 : 2,
        );

      expect(
        (await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze())
          .violations,
      ).toEqual([]);
      const overflow = await page.evaluate(
        () =>
          document.documentElement.scrollWidth -
          document.documentElement.clientWidth,
      );
      expect(overflow).toBeLessThanOrEqual(0);
      if (size.width === 390) {
        const box = await rowOf(page, 'example-org/shop')
          .locator('.release-version')
          .boundingBox();
        expect(box?.height).toBeGreaterThanOrEqual(44);
      }
    });
  }
});
