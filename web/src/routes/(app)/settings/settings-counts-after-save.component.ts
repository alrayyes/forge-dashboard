// A save can come back before the server knows any count: the first-ever save,
// or one before the first refresh finished, answers every ignoredTitleCounts
// entry null. The page then says "Counting…" and re-reads the saved settings
// a few times, two seconds apart, taking only the counts. Mocked GET and PUT;
// the page clock stands in for the waiting.
// https://github.com/alrayyes/forge-dashboard/issues/1676
//
// Moved from tests/settings-counts-after-save.spec.ts (#5931) with the test
// bodies kept: the real Settings page over a stand-in server.

import { beforeEach } from 'vitest';
import {
  AxeBuilder,
  expect,
  page as harness,
  Locator,
  type Page,
  type Route,
  test,
} from '#lib/page/pipeline-run-output-harness.js';
import FIXTURE from '#lib/settings-page.fixture.json';
import { setTimezoneSetting } from '#lib/time.svelte.js';
import { settingsBody } from '../../../../../tests/settings-body-helper';

// What the page's other cards ask for, as a fresh server answers it. A test's
// own route for /api/v1/settings is newer, so it wins.
beforeEach(async () => {
  setTimezoneSetting('');
  const answers: Record<string, unknown> = {
    ...FIXTURE.answers,
    // The fixture leaves out a field api/openapi.yaml requires.
    '/api/v1/setup': {
      ...FIXTURE.answers['/api/v1/setup'],
      forgejo: {
        ...FIXTURE.answers['/api/v1/setup'].forgejo,
        clientId: '',
      },
    },
    '/api/v1/tokens': [],
  };
  // The Display group saves the theme to its own route.
  await harness.route('**/api/v1/settings/theme', (route) =>
    route.fulfill({ json: {} }),
  );
  await harness.route(
    (url) => url.pathname in answers,
    (route) =>
      route.fulfill({
        json: answers[new URL(route.request().url()).pathname],
      }),
  );
});

async function standIn(page: Page, titles: string[]) {
  const state = {
    titles,
    // What a GET answers for the saved list; null entries until set.
    counts: null as Record<string, number | null> | null,
    gets: 0,
    puts: 0,
  };
  const body = (counts: (number | null)[]) =>
    settingsBody({
      githubAppInstalled: false,
      githubAppConfigured: false,
      forgejoUrl: '',
      renovateRebaseLabel: '',
      renovateAuthors: [],
      theme: '',
      hideDependencyDashboard: false,
      ignoredTitles: state.titles,
      ignoredTitleCounts: counts,
    });
  await page.route(
    (url) => url.pathname === '/api/v1/settings',
    (route: Route) => {
      const request = route.request();
      if (request.method() === 'PUT') {
        state.puts++;
        // A save of another field keeps the list, as the server does (#6205).
        state.titles =
          (request.postDataJSON() as { ignoredTitles?: string[] })
            .ignoredTitles ?? state.titles;
        // The save is counted against the snapshot from before it.
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(body(state.titles.map(() => null))),
        });
      }
      state.gets++;
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(
          body(state.titles.map((t) => state.counts?.[t] ?? null)),
        ),
      });
    },
  );
  return state;
}

const section = (page: Page) => page.locator('#issue-settings');
const rows = (page: Page) => section(page).locator('#ignored-titles > li');
// The rows whose `code` holds the pattern. The harness has no `filter({ has })`.
const row = (page: Page, text: string) =>
  new Locator(
    () =>
      rows(page)
        .all()
        .filter((li) =>
          li
            .querySelector('code')
            ?.textContent?.toLowerCase()
            .includes(text.toLowerCase()),
        ),
    `ignored title ${text}`,
  );
const remove = (page: Page, text: string) =>
  page.getByRole('button', { name: `Remove ${text}` });

async function addPattern(page: Page, text: string) {
  await section(page).getByRole('textbox', { name: 'Pattern' }).fill(text);
  await section(page).getByRole('button', { name: 'Add' }).click();
}

// Playwright's `networkidle`: no new request for half a second. The real
// timer, as the test's clock is fake by then.
const realTimeout = window.setTimeout.bind(window);
async function idle(seen: string[]) {
  let count = -1;
  while (count !== seen.length) {
    count = seen.length;
    await new Promise((done) => realTimeout(done, 500));
  }
}

// Each re-read is scheduled once the one before it has been answered, so one
// big jump of the clock fires only the first. Step it until the Nth GET.
async function untilGets(page: Page, server: { gets: number }, total: number) {
  await expect
    .poll(async () => {
      await page.clock.runFor(2000);
      return server.gets;
    })
    .toBe(total);
}

async function firstSave(page: Page, pattern: string) {
  await page.clock.install();
  const seen: string[] = [];
  page.on('request', (r) => seen.push(r.url()));
  await page.goto('/settings.html#behaviour');
  await expect(
    section(page).getByRole('heading', { name: 'Issues' }),
  ).toBeVisible();
  // Loading reads the settings again after the setup details. Not a re-read to
  // count.
  await idle(seen);
  await addPattern(page, pattern);
  await expect(page.locator('#issues-status')).toHaveText('Saved.');
}

test.describe('Settings: counting after the first save (#1676)', () => {
  test('says Counting… then the number, without a reload', async ({ page }) => {
    const server = await standIn(page, []);
    await firstSave(page, '^Weekly');
    await expect(row(page, '^Weekly')).toContainText('Counting…');
    await expect(remove(page, '^Weekly')).toHaveAccessibleDescription(
      'Counting…',
    );
    await expect(
      page.locator('[role="status"]', { hasText: 'Counting' }),
    ).toHaveCount(0);
    await page.clock.runFor(2000);
    await expect(row(page, '^Weekly')).toContainText('Counting…');
    server.counts = { '^Weekly': 2 };
    await page.clock.runFor(2000);
    await expect(row(page, '^Weekly')).toContainText('hides 2 issues');
    await expect(row(page, '^Weekly')).not.toContainText('Counting');
    await expect(remove(page, '^Weekly')).toHaveAccessibleDescription(
      'hides 2 issues',
    );
    // It stopped at the first answer.
    const gets = server.gets;
    await page.clock.runFor(10000);
    expect(server.gets).toBe(gets);
  });

  test('a forge that never answers ends with nothing shown', async ({
    page,
  }) => {
    const server = await standIn(page, []);
    await firstSave(page, '^Weekly');
    await expect(row(page, '^Weekly')).toContainText('Counting…');
    const before = server.gets;
    await untilGets(page, server, before + 5);
    await expect(section(page)).not.toContainText('Counting');
    await expect(section(page)).not.toContainText('hides');
    await expect(section(page).locator('.pattern-count')).toHaveCount(0);
    expect(server.gets - before).toBe(5);
    await page.clock.runFor(2000);
    await page.clock.runFor(2000);
    await page.clock.runFor(2000);
    expect(server.gets - before).toBe(5);
    const widths = await page.evaluate(() => ({
      scroll: document.documentElement.scrollWidth,
      client: document.documentElement.clientWidth,
    }));
    expect(widths.scroll).toBeLessThanOrEqual(widths.client);
  });

  // An edit to the list saves at once, so it ends the first save's retries and
  // starts one run of its own, which reads the counts once they are there.
  test('editing the list stops the retries and keeps the form', async ({
    page,
  }) => {
    const server = await standIn(page, []);
    await firstSave(page, '^Weekly');
    await expect(row(page, '^Weekly')).toContainText('Counting…');
    await section(page).getByRole('textbox', { name: 'Pattern' }).fill('^half');
    await addPattern(page, '^added');
    await expect(row(page, '^added')).toContainText('Counting…');
    await section(page)
      .getByRole('textbox', { name: 'Pattern' })
      .fill('^typing');
    const before = server.gets;
    server.counts = { '^Weekly': 7, '^added': 1 };
    await page.clock.runFor(2000);
    await expect(row(page, '^Weekly')).toContainText('hides 7 issues');
    await expect(row(page, '^added')).toContainText('hides 1 issue');
    // One re-read, then it stopped: not two runs, the old one and the new.
    await page.clock.runFor(2000);
    await page.clock.runFor(2000);
    expect(server.gets - before).toBe(1);
    await expect(section(page)).not.toContainText('Counting');
    await expect(rows(page)).toHaveCount(2);
    await expect(
      section(page).getByRole('textbox', { name: 'Pattern' }),
    ).toHaveValue('^typing');
  });

  test('a later GET never clobbers edits made while it was waiting', async ({
    page,
  }) => {
    const server = await standIn(page, []);
    await firstSave(page, '^Weekly');
    server.counts = { '^Weekly': 3 };
    // Edit a text field, not the list: the retries go on and take only counts.
    const label = page.locator('input[name="botRebaseLabel"]');
    await label.fill('mine');
    await page.clock.runFor(2000);
    await expect(row(page, '^Weekly')).toContainText('hides 3 issues');
    await expect(rows(page)).toHaveCount(1);
    await expect(label).toHaveValue('mine');
  });

  test('another save stops the retries and starts its own', async ({
    page,
  }) => {
    const server = await standIn(page, []);
    await firstSave(page, '^Weekly');
    await addPattern(page, '^second');
    await expect(row(page, '^second')).toContainText('Counting…');
    const before = server.gets;
    await untilGets(page, server, before + 5);
    await page.clock.runFor(2000);
    await page.clock.runFor(2000);
    // One run of five, not two overlapping runs.
    expect(server.gets - before).toBe(5);
  });

  test(`axe with Counting… shown at 360px, light and dark`, async ({
    page,
  }) => {
    for (const scheme of ['light', 'dark'] as const) {
      await test.step(`${scheme}`, async () => {
        await page.emulateMedia({ colorScheme: scheme });

        await page.setViewportSize({ width: 360, height: 780 });
        // Each `goto` mounts the page afresh, and the new stand-in starts
        // with an empty list, so the same pattern is saved again.
        await standIn(page, []);

        await firstSave(page, `^${'a'.repeat(150)}`);

        await expect(row(page, '^aaaa')).toContainText('Counting…');

        const widths = await page.evaluate(() => ({
          scroll: document.documentElement.scrollWidth,
          client: document.documentElement.clientWidth,
        }));

        expect(widths.scroll).toBeLessThanOrEqual(widths.client);

        const results = await new AxeBuilder({ page })
          .include('#issue-settings')
          .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
          .analyze();

        expect(results.violations).toEqual([]);
      });
    }
  });
});
