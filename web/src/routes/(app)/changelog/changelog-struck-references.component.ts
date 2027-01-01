// #6151: a number whose item is closed or merged is struck through on Release
// history, and its accessible name says so. An open number, one the server
// holds nothing about and one whose request failed are all drawn plain. One
// request carries the numbers of a page. Main branches rows are
// lib/branches-struck-references.component.ts.
// Moved from tests/struck-reference-numbers.spec.ts (#5931).
import { render } from 'vitest-browser-svelte';
import {
  AxeBuilder,
  expect,
  type Page,
  type Route,
  test,
} from '#lib/page/pipeline-run-output-harness.js';
import Changelog from './+page.svelte';
import '../../../style.css';

const REPO = 'example-org/shop';
const FORGE = `https://github.com/${REPO}`;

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

test.describe('Release history', () => {
  const NOTES = [
    '### Bug Fixes',
    `* **web:** fix it ([#21](${FORGE}/pull/21)), closes [#62](${FORGE}/issues/62)`,
    `* **api:** another ([#21](${FORGE}/pull/21)) and [#71](${FORGE}/issues/71)`,
    `* **web:** dropped ([#30](${FORGE}/pull/30))`,
  ].join('\n');

  async function open(page: Page) {
    await page.route('**/changelog.json', (route) =>
      route.fulfill({
        contentType: 'application/json',
        body: JSON.stringify({
          releases: [
            {
              version: '9.9.9',
              date: '2026-10-05',
              url: `${FORGE}/releases/tag/v9.9.9`,
              notes: NOTES,
            },
          ],
        }),
      }),
    );
    await render(Changelog, {
      target: document.body.appendChild(document.createElement('main')),
    });
    await expect(page.locator('.release-notes a.mono').first()).toBeVisible();
  }
  const ref = (page: Page, n: number) =>
    page.locator(`.release-notes a[data-ref-number="${n}"]`).first();

  test('done numbers are struck and named, others plain, from one request', async ({
    page,
  }) => {
    const bodies = await answerStates(page, {
      21: 'merged',
      30: 'closed',
      62: 'open',
    });
    await open(page);
    await expect(ref(page, 21)).toHaveClass(/ref-struck/);

    expect(bodies).toHaveLength(1);
    expect(bodies[0].items.map((i) => i.number).sort((a, b) => a - b)).toEqual([
      21, 30, 62, 71,
    ]);
    expect(bodies[0].items.every((i) => i.forge === 'github')).toBe(true);

    await expect(ref(page, 21)).toHaveAccessibleName('#21, merged');
    await expect(ref(page, 30)).toHaveAccessibleName('#30, closed');
    expect((await lineOf(ref(page, 21))).line).toBe('underline line-through');
    for (const n of [62, 71]) {
      await expect(ref(page, n)).not.toHaveClass(/ref-struck/);
      await expect(ref(page, n)).toHaveAccessibleName(`#${n}`);
      expect((await lineOf(ref(page, n))).line).not.toContain('line-through');
    }
  });

  test('a failed request leaves every number plain', async ({ page }) => {
    await answerStates(page, {}, 500);
    await open(page);
    await expect(ref(page, 21)).toBeVisible();
    await expect(page.locator('.release-notes .ref-struck')).toHaveCount(0);
  });

  for (const theme of ['light', 'dark']) {
    test(`a struck number is readable and axe passes in ${theme}`, async ({
      page,
    }) => {
      await answerStates(page, { 21: 'merged', 30: 'closed' });
      setTheme(theme);
      await open(page);
      await expect(ref(page, 21)).toHaveClass(/ref-struck/);
      await axe(page);
    });
  }
});
