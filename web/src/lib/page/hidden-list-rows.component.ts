import { fullPullRequest } from '../../../../tests/full-rows-helper';
import generated from '../../../../tests/generated/forge-capabilities.json';
import { fullDashboard } from '../data/pull-dashboard-fixture';
import {
  AxeBuilder,
  expect,
  type Locator,
  type Page,
  type Route,
  test,
} from './pipeline-run-output-harness';

// The Hidden list draws each pull request as the Pull requests page does
// (#6483): the same row, so the same structure and styles, with Restore in the
// row's action bar. The server answers the hidden read from what it holds.
// The real page is mounted over a stand-in server. Moved whole from
// tests/hidden-list-rows.spec.ts (#5931).
// https://github.com/alrayyes/forge-dashboard/issues/6483

const table = generated as { forges: Record<string, object> };
const health = {
  forge: 'github',
  reachable: true,
  repoCount: 1,
  capabilities: { ...table.forges.github },
};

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

// Playwright's `networkidle`: no new request for half a second.
async function idle(seen: string[]) {
  let count = -1;
  while (count !== seen.length) {
    count = seen.length;
    await new Promise((done) => setTimeout(done, 500));
  }
}

function makePR(number: number, overrides: Record<string, unknown> = {}) {
  return fullPullRequest({
    forge: 'github',
    repo: 'alrayyes/forge-dashboard',
    number,
    title: `Pull request ${number}`,
    url: `https://example.com/${number}`,
    author: 'claude',
    draft: false,
    ci: 'success',
    labels: [{ name: 'enhancement', color: 'a2eeef' }],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    mergeStatus: 'mergeable',
    behind: false,
    kind: 'regular',
    allowedActions: [{ action: 'merge' }, { action: 'close' }],
    ...overrides,
  });
}

// Every API request the page makes, as path and query, from the browser's own
// request events (not from the mocked routes, which see only what they match).
function watchApi(page: Page) {
  const seen: string[] = [];
  page.on('request', (req) => {
    const url = new URL(req.url());
    if (url.pathname.startsWith('/api/')) seen.push(url.pathname + url.search);
  });
  return seen;
}

// The page's own start-up asks and the stream's retries, which can land at any
// time and are not part of what opening the list asks for. Named one by one, so
// that anything else still counts.
const STARTUP = new Set(
  [
    'version',
    'v1/status',
    'v1/presence',
    'v1/setup',
    'v1/auth/session',
    'v1/settings/theme',
    'v1/settings/timezone',
    'v1/settings/filter-state',
    'v1/dashboard/stream',
  ].map((path) => `/api/${path}`),
);

function reads(seen: string[]) {
  return seen.filter((path) => !STARTUP.has(path.split('?')[0]));
}

async function open(page: Page) {
  const seen = watchApi(page);
  const answer = (route: Route) => {
    const url = new URL(route.request().url());
    const all = url.searchParams.get('includeHidden') === 'true';
    const shownOne = makePR(1);
    const hiddenOne = makePR(2, {
      hidden: true,
      hiddenUntil: new Date(Date.now() + 6 * 86_400_000).toISOString(),
    });
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        ...fullDashboard(all ? [shownOne, hiddenOne] : [shownOne]),
        forges: [health],
        hiddenPullRequests: 1,
      }),
    });
  };
  window.EventSource = DeadSource as unknown as typeof EventSource;
  // As tests/server-fixture.ts does: a reader who left the filters open.
  await page.addInitScript(() => {
    localStorage.setItem('forge-board-filters-open', 'yes');
    document.documentElement.setAttribute('data-filters-open', '');
  });
  await page.route('**/api/v1/dashboard*', answer);
  await page.route('**/api/v1/dashboard/refresh*', answer);
  await page.goto('/pull-requests.html');
  await expect(page.locator('#pr-rows .row').first()).toBeVisible();
  await idle(seen);
  const before = seen.length;
  await page.getByRole('button', { name: /^\d+ hidden/ }).click();
  await expect(page.locator('#hidden-prs-panel .row').first()).toBeVisible();
  return { seen, before };
}

const STYLES = [
  'display',
  'rowGap',
  'columnGap',
  'paddingTop',
  'paddingLeft',
  'borderBottomWidth',
  'fontSize',
] as const;

function styleOf(el: Locator, props: readonly string[]) {
  return el.evaluate((node, names) => {
    const css = getComputedStyle(node);
    return names.map((n) => css[n as keyof CSSStyleDeclaration] as string);
  }, props as string[]);
}

for (const width of [390, 768, 1280]) {
  test.describe(`Hidden list at ${width}px`, () => {
    test.beforeEach(async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
    });

    test('a hidden row has the structure and styles of a Pull requests row', async ({
      page,
    }) => {
      await open(page);
      const shown = page.locator('#pr-rows .row').first();
      const hidden = page.locator('#hidden-prs-panel .row').first();
      await expect(hidden).toBeVisible();

      for (const part of [
        ':scope > .repo',
        ':scope > .title-cell',
        ':scope > .row-meta',
        '.title',
        '.label-chip',
        '.repo-name',
      ]) {
        await expect(hidden.locator(part).first()).toBeVisible();
        expect(
          await styleOf(hidden.locator(part).first(), STYLES),
          part,
        ).toEqual(await styleOf(shown.locator(part).first(), STYLES));
      }
      expect(await styleOf(hidden, STYLES)).toEqual(
        await styleOf(shown, STYLES),
      );
    });

    test('Restore is in the row action bar and the chip says when it comes back', async ({
      page,
    }) => {
      await open(page);
      const hidden = page.locator('#hidden-prs-panel .row').first();
      await expect(
        hidden
          .locator('.row-action-bar')
          .getByRole('button', { name: /^Restore/ }),
      ).toBeVisible();
      await expect(hidden).toContainText('Hidden · back in 6 days');
    });

    test('opening the list asks only the server for what it holds', async ({
      page,
    }) => {
      const { seen, before } = await open(page);
      const row = page.locator('#hidden-prs-panel .row').first();
      // What would start a live read on a pull request row.
      await row.hover();
      await row.getByRole('button').first().focus();
      await idle(seen);
      // A late start-up ask, as a loaded machine gives: it must not count.
      await page.evaluate(() => fetch('/api/v1/status'));
      expect(reads(seen.slice(before))).toEqual([
        '/api/v1/dashboard?includeHidden=true',
      ]);
    });

    test('the request watch sees a details read, so a silent one would fail', async ({
      page,
    }) => {
      const { seen, before } = await open(page);
      await page.evaluate(() =>
        fetch('/api/v1/pull-requests/details?forge=hub&fullName=o/r&number=2'),
      );
      expect(reads(seen.slice(before))).toContain(
        '/api/v1/pull-requests/details?forge=hub&fullName=o/r&number=2',
      );
    });

    test('axe finds nothing in light and dark', async ({ page }) => {
      await open(page);
      for (const scheme of ['light', 'dark'] as const) {
        await page.emulateMedia({ colorScheme: scheme });
        const results = await new AxeBuilder({ page })
          .include('#hidden-prs-panel')
          .analyze();
        expect(results.violations, scheme).toEqual([]);
      }
    });
  });
}
