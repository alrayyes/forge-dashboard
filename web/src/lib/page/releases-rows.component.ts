import { afterEach, beforeEach } from 'vitest';
import {
  allowedActionsFixture,
  allowedActionsFor,
  installAllowedActionsStandIn,
  outputFor,
  statusFor,
} from '../../../../tests/allowed-actions-stand-in';
import { pullRequestDetailsBody } from '../../../../tests/details-body-helper';
import capabilities from '../../../../tests/generated/forge-capabilities.json';
import '../../style.css';
import { fullDashboard } from '../data/pull-dashboard-fixture';
import { body as releasesBody } from '../data/releases-fixture';
import { releasePackages } from '../release-packages.svelte.js';
import {
  AxeBuilder,
  expect,
  type Page,
  type Route,
  test,
} from './pipeline-run-output-harness';

// Moved from tests/releases-rows.spec.ts (#9344): the page only reads what a stand-in
// server answers, so the harness mounts it without the built app.

// As tests/fixtures.ts does for every page: the fields a mocked pull request
// leaves out, `allowedActions` among them, come from the server's table.
beforeEach(() =>
  installAllowedActionsStandIn(allowedActionsFixture, outputFor),
);

const forgeHealth = (forge: keyof typeof capabilities.forges) => ({
  forge,
  reachable: true,
  repoCount: 1,
  capabilities: { ...capabilities.forges[forge] },
});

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

let stopPackages = () => {};
afterEach(() => stopPackages());

async function open(page: Page, packages: unknown[] = []) {
  await page.route('**/api/v1/packages*', (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ packages }),
    }),
  );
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
  // The route's own page starts this beside the dashboard the harness mounts.
  stopPackages = releasePackages.watch();
  await expect(page.locator('#pr-rows > .row')).toHaveCount(ROWS.length);
}

const rowOf = (page: Page, repo: string) =>
  page.locator('#pr-rows > .row', { hasText: repo });

test.beforeEach(async ({ page }) => {
  await page.route('**/api/v1/releases?*', (route: Route) =>
    route.fulfill({ json: releasesBody([]) }),
  );
});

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
    // The version is a ref chip (#8252): the pill is the button. Its box is
    // the cue, so the tag inside it is not underlined (#8613).
    await expect(version.locator('.ref-chip')).toBeVisible();
    await expect(version.locator('.ref-chip-text')).toHaveCSS(
      'text-decoration-line',
      'none',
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
    await expect(behind.locator('.merge-pill.behind')).toHaveCount(0);
    await expect(
      behind.locator('.status-cell > .sr-only').filter({ hasText: 'Behind' }),
    ).toHaveCount(1);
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
      const heights = await page
        .locator('#pr-rows > .row')
        .evaluateAll((all) => all.map((r) => r.getBoundingClientRect().height));
      // Every row keeps one height whatever the state, the behind one too:
      // its Update branch stands with the other buttons (#8472).
      expect(
        Math.max(...heights) - Math.min(...heights),
        `heights ${heights.join(', ')}`,
      ).toBeLessThanOrEqual(2);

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

// The package pill beside a Releases row's version (#8182).
const published = (
  forge: string,
  fullName: string,
  type: string,
  version: string,
) => ({
  forge,
  fullName,
  type,
  name: fullName.split('/')[1],
  version,
  url: `https://example.com/${fullName}/packages/${type}`,
  at: minutesAgo(5),
});

const PACKAGES = [
  published('github', 'example-org/shop', 'npm', '4.81.0'),
  published('github', 'example-org/shop', 'container', 'v4.81.0'),
  published('github', 'example-org/shop', 'maven', '4.81.0'),
  // A version that is not the row's, and a repository that has no row.
  published('github', 'example-org/billing', 'npm', '4.97.0'),
  published('github', 'example-org/gone', 'npm', '4.99.0'),
  published('forgejo', 'example-team/infra', 'container', '4.95.0'),
];

test.describe('Releases rows show the package pill (#8182)', () => {
  test('a release with packages of its version shows two pills and +N beside the tag', async ({
    page,
  }) => {
    await open(page, PACKAGES);

    const shop = rowOf(page, 'example-org/shop');
    await expect(shop.getByTestId('package-pill')).toHaveText([
      /container/,
      /maven/,
    ]);
    await expect(shop.getByTestId('package-more')).toContainText('+1');
    const tag = await shop.locator('.release-version').boundingBox();
    const pill = await shop.getByTestId('package-pill').first().boundingBox();
    // After the tag in reading order: beside it, or on the next line when the
    // title cell has no room left.
    const beside = pill!.x >= tag!.x + tag!.width - 1;
    const below = pill!.y >= tag!.y + tag!.height - 1;
    expect(beside || below).toBe(true);

    const infra = rowOf(page, 'example-team/infra');
    await expect(infra.getByTestId('package-pill')).toHaveText([/container/]);
    await expect(infra.getByTestId('package-more')).toHaveCount(0);
    // No package of its version, so no pill.
    await expect(
      rowOf(page, 'example-org/billing').getByTestId('package-pills'),
    ).toHaveCount(0);
    await expect(
      rowOf(page, 'example-org/search').getByTestId('package-pills'),
    ).toHaveCount(0);
  });

  test('a pill opens the package, and the row stays closed', async ({
    page,
  }) => {
    await open(page, PACKAGES);
    const pill = rowOf(page, 'example-org/shop')
      .getByTestId('package-pill')
      .first();

    await expect(pill).toHaveAttribute(
      'href',
      'https://example.com/example-org/shop/packages/container',
    );
    await expect(pill).toHaveAttribute('target', '_blank');
    await expect(pill).toHaveAccessibleName(
      'container package shop v4.81.0, open',
    );
    await expect(page.getByRole('dialog')).toHaveCount(0);
  });

  for (const scheme of ['light', 'dark'] as const) {
    for (const size of [
      { width: 1280, height: 900 },
      { width: 768, height: 900 },
      { width: 390, height: 844 },
      { width: 320, height: 640 },
      { width: 740, height: 320 },
      { width: 480, height: 270 },
    ]) {
      test(`draws the pill at ${size.width}x${size.height} in ${scheme} with no axe violations or overflow`, async ({
        page,
      }) => {
        await page.emulateMedia({ colorScheme: scheme });
        await page.setViewportSize(size);
        await open(page, PACKAGES);

        const pill = rowOf(page, 'example-org/shop')
          .getByTestId('package-pill')
          .first();
        await pill.scrollIntoViewIfNeeded();
        const box = await pill.boundingBox();
        expect(box!.height).toBeGreaterThanOrEqual(24);
        expect(box!.height).toBeLessThan(30);
        if (size.width <= 760) {
          // The 44px tap target reaches past the 24px box.
          const target = await pill.evaluate((el) => {
            const after = getComputedStyle(el, '::after');
            return (
              el.getBoundingClientRect().height + -parseFloat(after.top) * 2
            );
          });
          expect(target).toBeGreaterThanOrEqual(44);
        }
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
      });
    }
  }
});
