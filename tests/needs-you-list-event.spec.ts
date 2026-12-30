import AxeBuilder from '@axe-core/playwright';
import { expect } from '@playwright/test';
import { installFakeStream, pushNamedStream } from './fake-stream-helper';
import { forgeHealth } from './forge-health-helper';
import { mainBranchesBody } from './main-branches-body-helper';
import { test } from './server-fixture';

// The open Needs you page reads its lists again on the stream's event (#9142).
// Why a browser: the page has to wire the stream to each list it draws. That
// the server sends the event is a Go stream test.

const mirror = {
  forge: 'forgejo',
  fullName: 'demo-org/infra',
  host: 'mirror.example.net',
  error: 'Authentication failed.',
  failingSince: new Date(Date.now() - 2 * 3_600_000).toISOString(),
  mirrors: 1,
  url: 'https://forge.example.test/demo-org/infra/settings',
  hideId: 'mirror-1',
  hidden: false,
};

test.afterEach(async ({ page }) => {
  await page.unrouteAll({ behavior: 'wait' });
});

test('a push mirror failure comes and goes without a reload', async ({
  page,
}) => {
  await installFakeStream(page);
  await page.route('**/api/v1/main-branches', (route) =>
    route.fulfill({
      json: mainBranchesBody({
        forges: [forgeHealth('forgejo')],
        generatedAt: new Date().toISOString(),
        branches: [],
      }),
    }),
  );
  let mirrors: (typeof mirror)[] = [];
  let reads = 0;
  await page.route('**/api/v1/push-mirrors', (route) => {
    reads++;
    return route.fulfill({ json: { mirrors } });
  });
  await page.goto('/needs-you.html');
  const card = page.getByRole('region', { name: /Needs you/ });
  await expect.poll(() => reads).toBeGreaterThan(0);
  const line = card.getByText(
    'Push mirror of demo-org/infra to mirror.example.net is failing.',
  );
  await expect(line).toHaveCount(0);

  mirrors = [mirror];
  await pushNamedStream(page, 'needsYou', {});
  await expect(line).toBeVisible();
  const axe = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze();
  expect(axe.violations).toEqual([]);

  mirrors = [];
  await pushNamedStream(page, 'needsYou', {});
  await expect(line).toHaveCount(0);
});
