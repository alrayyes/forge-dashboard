import { dashboardBody } from '../../../../tests/dashboard-body-helper';
import { fullPullRequest } from '../../../../tests/full-rows-helper';
import generated from '../../../../tests/generated/forge-capabilities.json';
import { fullDashboard } from '../data/pull-dashboard-fixture';
import {
  AxeBuilder,
  expect,
  Locator,
  type Page,
  type Route,
  test,
} from './pipeline-run-output-harness';

// A click anywhere on a choice in a multi-select filter ticks its box, not
// only a click on the box itself (#4093). The row is one <label>, so the
// browser should do this on its own; the spec pins that it does, on the
// name, the padding and the picture, at desktop and phone width. The real page
// is mounted over a stand-in server. Moved whole from
// tests/pick-row-click.spec.ts (#5931).

const table = generated as { forges: Record<string, object> };
const health = (repoCount: number) => ({
  forge: 'github',
  reachable: true,
  repoCount,
  capabilities: { ...table.forges.github },
});

function pr(repo: string, n: number) {
  return fullPullRequest({
    forge: 'github',
    repo,
    number: n,
    title: `Change ${n}`,
    url: `https://example.com/${n}`,
    author: 'alice',
    draft: false,
    ci: 'success',
    mergeStatus: 'mergeable',
    labels: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  });
}

const snapshot = (prs: ReturnType<typeof pr>[]) =>
  dashboardBody({
    ...fullDashboard(prs),
    generatedAt: new Date().toISOString(),
    forges: [health(prs.length)],
    issues: [],
    repos: [],
    hiddenDrafts: 0,
  });

const FEW = [pr('alrayyes/app', 1), pr('alrayyes/lib', 2)];
const MANY = Array.from({ length: 22 }, (_, i) =>
  pr(`alrayyes/r${String(i).padStart(2, '0')}`, i + 1),
);

// The stream never connects, as the spec's aborted request never did.
class DeadSource extends EventTarget {
  readyState = 2;
  onerror: ((e: Event) => void) | null = null;
  constructor() {
    super();
    queueMicrotask(() => {
      const failed = new Event('error');
      this.onerror?.(failed);
      this.dispatchEvent(failed);
    });
  }
  close() {}
}

// Wider screens draw the Filters button too (#5896), so its being there does
// not say whether it opens a sheet. The width does.
const filtersInSheet = () =>
  window.matchMedia(
    '(width <= 760px), (max-height: 440px) and (orientation: landscape)',
  ).matches;

async function open(page: Page, prs: ReturnType<typeof pr>[]) {
  window.EventSource = DeadSource as unknown as typeof EventSource;
  // As tests/server-fixture.ts does: a reader who left the filters open.
  await page.addInitScript(() => {
    localStorage.setItem('forge-board-filters-open', 'yes');
    document.documentElement.setAttribute('data-filters-open', '');
  });
  await page.route('**/api/v1/dashboard*', (route: Route) =>
    route.fulfill({ json: snapshot(prs) }),
  );
  await page.goto('/pull-requests.html');
  await expect(page.locator('#pr-rows > .row')).toHaveCount(prs.length);
  const filters = page.getByRole('button', { name: /^Filters/ });
  const button = page.locator('#shared-repo-filter-button:visible').first();
  // The bar is not drawn until the list is known (#4276).
  // Wider screens draw both (#5896).
  await expect
    .poll(() => [...filters.all(), ...button.all()].length)
    .toBeGreaterThan(0);
  if (filtersInSheet()) await filters.click();
  await button.click();
  return new Locator(
    () => button.all().map((el) => el.parentElement as Element),
    'repo filter',
  );
}

const sizes = [
  { name: 'desktop', width: 1280, height: 800 },
  { name: 'phone', width: 390, height: 844 },
] as const;

for (const size of sizes) {
  test.describe(`a click on a pick row, ${size.name}`, () => {
    test.beforeEach(async ({ page }) => {
      await page.setViewportSize({ width: size.width, height: size.height });
    });

    test('the name ticks the box, and again unticks it', async ({ page }) => {
      const host = await open(page, FEW);
      const box = host.getByRole('checkbox', { name: 'alrayyes/app' });
      await host.locator('.pick-name', { hasText: 'alrayyes/app' }).click();
      await expect(box).toBeChecked();
      await expect(page.locator('#pr-rows > .row')).toHaveCount(1);
      await host.locator('.pick-name', { hasText: 'alrayyes/app' }).click();
      await expect(box).not.toBeChecked();
      await expect(page.locator('#pr-rows > .row')).toHaveCount(2);
    });

    test('the row padding and the picture tick it too', async ({ page }) => {
      const host = await open(page, FEW);
      const row = host.locator('.label-filter-option', {
        hasText: 'alrayyes/lib',
      });
      const box = host.getByRole('checkbox', { name: 'alrayyes/lib' });
      const area = await row.boundingBox();
      if (!area) throw new Error('row not laid out');
      // The far right edge of the row is padding, past the name's text.
      await row.click({ position: { x: area.width - 4, y: area.height / 2 } });
      await expect(box).toBeChecked();
      await row.click({ position: { x: area.width - 4, y: area.height / 2 } });
      await expect(box).not.toBeChecked();
      const image = row.locator('.pick-image');
      if (await image.count()) {
        await image.click();
        await expect(box).toBeChecked();
      }
    });

    test('at the 20-pick cap a click on an unticked row changes nothing', async ({
      page,
    }) => {
      const host = await open(page, MANY);
      for (let i = 0; i < 20; i++)
        await host
          .locator('.pick-name', {
            hasText: `alrayyes/r${String(i).padStart(2, '0')}`,
          })
          .click();
      await expect(host.getByRole('checkbox', { checked: true })).toHaveCount(
        20,
      );
      const hint = host.locator('.label-filter-hint');
      await expect(hint).toContainText('Up to 20');
      const rows = await page.locator('#pr-rows > .row').count();
      await host
        .locator('.pick-name', { hasText: 'alrayyes/r21' })
        .click({ force: true });
      await expect(host.getByRole('checkbox', { checked: true })).toHaveCount(
        20,
      );
      await expect(page.locator('#pr-rows > .row')).toHaveCount(rows);
      await expect(hint).toContainText('Up to 20');
    });

    test('Tab then Space still toggles and keeps focus', async ({ page }) => {
      const host = await open(page, FEW);
      const box = host.getByRole('checkbox', { name: 'alrayyes/app' });
      await box.focus();
      await page.keyboard.press('Space');
      await expect(box).toBeChecked();
      await expect(box).toBeFocused();
    });

    test('after a press, Tab out of the panel still closes it', async ({
      page,
    }) => {
      const host = await open(page, FEW);
      const button = host.locator('#shared-repo-filter-button');
      await host.locator('.pick-name', { hasText: 'alrayyes/app' }).click();
      await expect(button).toHaveAttribute('aria-expanded', 'true');
      for (let i = 0; i < 8; i++) {
        if ((await button.getAttribute('aria-expanded')) === 'false') break;
        await page.keyboard.press('Tab');
      }
      await expect(button).toHaveAttribute('aria-expanded', 'false');
    });

    test('after a press, a click outside still closes the panel', async ({
      page,
    }) => {
      const host = await open(page, FEW);
      const button = page.locator('#shared-repo-filter-button').first();
      await host.locator('.pick-name', { hasText: 'alrayyes/app' }).click();
      await expect(button).toHaveAttribute('aria-expanded', 'true');
      // On the phone the open sheet covers the page, so click its heading.
      const heading = page.getByRole('heading', { name: 'Filters' });
      if (heading.all().some((el) => el.checkVisibility()))
        await heading.click();
      else await page.mouse.click(4, 4);
      await expect(button).toHaveAttribute('aria-expanded', 'false');
    });

    test('a press whose pointerup never arrives does not stop Tab closing the panel', async ({
      page,
    }) => {
      const host = await open(page, FEW);
      const button = host.locator('#shared-repo-filter-button');
      const first = await host.locator('.label-filter-option').first().one();
      first.dispatchEvent(
        new PointerEvent('pointerdown', {
          bubbles: true,
          cancelable: true,
          composed: true,
        }),
      );
      await host.getByRole('checkbox').first().focus();
      for (let i = 0; i < 8; i++) {
        if ((await button.getAttribute('aria-expanded')) === 'false') break;
        await page.keyboard.press('Tab');
      }
      await expect(button).toHaveAttribute('aria-expanded', 'false');
    });

    for (const scheme of ['light', 'dark'] as const) {
      test(`${scheme}: no axe-core violations with the panel open`, async ({
        page,
      }) => {
        await page.emulateMedia({ colorScheme: scheme });
        const host = await open(page, FEW);
        await host.locator('.pick-name', { hasText: 'alrayyes/app' }).click();
        const results = await new AxeBuilder({ page })
          .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
          .analyze();
        expect(results.violations).toEqual([]);
      });
    }
  });
}
