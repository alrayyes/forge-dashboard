import AxeBuilder from '@axe-core/playwright';
import { expect, type Page } from '@playwright/test';
import { dashboardBody } from './dashboard-body-helper';
import { pullRequestDetailsBody } from './details-body-helper';
import { forgeHealth } from './forge-health-helper';
import { test } from './server-fixture';

// Task list items in the details pop-up show as read-only checkboxes.
// https://github.com/alrayyes/forge-dashboard/issues/1655
// Mocks /api/v1/dashboard and /api/v1/pull-requests/details only.

const reactions = {
  thumbsUp: { count: 0, logins: [] },
  thumbsDown: { count: 0, logins: [] },
};

const DESCRIPTION = [
  'Checklist:',
  '',
  '- [x] done item',
  '- [ ] open item with a [link](https://example.org/x)',
  '- plain `[x]` in code, [x] mid-sentence',
  '',
  `- [x] foo\`code\`bar and *em*baz plus a [link](https://example.org/x)tail, ${'then a long wrapped line '.repeat(6)}`,
  '',
  'Not a task: [x] mid-sentence.',
].join('\n');

async function openDialog(page: Page, description = DESCRIPTION) {
  await page.route('**/api/v1/dashboard/stream*', (route) => route.abort());
  await page.route('**/api/v1/dashboard*', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(
        dashboardBody({
          generatedAt: new Date().toISOString(),
          forges: [forgeHealth('github')],
          pullRequests: [
            {
              forge: 'github',
              repo: 'alrayyes/forge-dashboard',
              number: 42,
              title: 'Add structured logging',
              url: 'https://example.com/42',
              author: 'ryankes',
              draft: false,
              ci: 'success',
              labels: [],
              createdAt: new Date(Date.now() - 3_600_000).toISOString(),
              updatedAt: new Date().toISOString(),
              mergeStatus: 'mergeable',
              behind: false,
              kind: 'regular',
            },
          ],
          issues: [],
        }),
      ),
    }),
  );
  await page.route('**/api/v1/pull-requests/details*', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(
        pullRequestDetailsBody({
          description: {
            text: description,
            format: 'markdown',
            truncated: false,
            edited: false,
            reactions,
          },
          comments: [],
          commentCount: 0,
          commentsTruncated: false,
          releaseNotes: null,
        }),
      ),
    }),
  );
  await page.goto('/pull-requests.html');
  await page
    .locator('#pr-rows .row')
    .first()
    .getByRole('button', { name: /^#\d+ / })
    .click();
  const dialog = page.getByRole('dialog', { name: /^Pull request details/ });
  await expect(dialog).toBeVisible();
  return dialog;
}

for (const scheme of ['light', 'dark'] as const) {
  test(`task list items are read-only checkboxes (${scheme}, 360px)`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: scheme });
    await page.setViewportSize({ width: 360, height: 740 });
    const dialog = await openDialog(page);

    const done = dialog.getByRole('checkbox', { name: 'done item' });
    const open = dialog.getByRole('checkbox', {
      name: 'open item with a link',
    });
    await expect(done).toBeChecked();
    await expect(open).not.toBeChecked();
    await expect(dialog.getByRole('checkbox')).toHaveCount(3);
    await expect(done).toBeDisabled();
    await expect(open).toBeDisabled();

    // The tick is drawn by CSS: no image, so no data: URL for the policy.
    await expect(done).toHaveCSS('background-image', 'none');
    // Retries until the stylesheet has drawn the tick.
    await expect
      .poll(() =>
        done.evaluate((el) => getComputedStyle(el, '::before').content),
      )
      .not.toBe('none');

    // A click changes nothing.
    await done.click({ force: true });
    await open.click({ force: true });
    await expect(done).toBeChecked();
    await expect(open).not.toBeChecked();

    // No literal task markers; [x] elsewhere is unchanged.
    const text = dialog.locator('.details-body .markdown').first();
    await expect(text).not.toContainText('[ ]');
    await expect(text.locator('code').first()).toHaveText('[x]');
    await expect(text).toContainText('mid-sentence');
    await expect(text).toContainText('Not a task: [x] mid-sentence.');

    // The checkbox sits next to its text and the sheet doesn't scroll sideways.
    await expect
      .poll(() => dialog.evaluate((el) => el.scrollWidth - el.clientWidth))
      .toBe(0);
    await expect
      .poll(async () => (await done.boundingBox())?.width)
      .toBeGreaterThanOrEqual(12);

    const results = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
      .analyze();
    expect(results.violations).toEqual([]);
  });
}

for (const scheme of ['light', 'dark'] as const) {
  test(`an item with inline formatting flows as normal text (${scheme}, 360px)`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: scheme });
    await page.setViewportSize({ width: 360, height: 740 });
    const inline = `foo\`code\`bar and *em*baz plus a [link](https://example.org/x)tail, ${'then a long wrapped line '.repeat(6)}`;
    const dialog = await openDialog(page, `- [x] ${inline}\n\n${inline}`);
    const label = dialog.locator('label.task');
    await expect(label).toHaveCount(1);
    const paragraph = dialog.locator('.details-body .markdown > p').first();
    // The same text as a plain paragraph is the baseline: a flex label made
    // one-word columns and was far taller. One extra line covers the indent.
    await expect
      .poll(async () => {
        const task = await label.boundingBox();
        const para = await paragraph.boundingBox();
        if (!task || !para) return Infinity;
        return task.height - para.height;
      })
      .toBeLessThanOrEqual(22);
    // The text stays whole: no flex-item gaps inside the words.
    await expect(label).toContainText('foocodebar and embaz plus a linktail');
    // The box sits on the first line.
    await expect
      .poll(async () => {
        const task = await label.boundingBox();
        const box = await label.locator('input').boundingBox();
        return task && box ? box.y - task.y : Infinity;
      })
      .toBeLessThan(12);
    await expect
      .poll(() => dialog.evaluate((el) => el.scrollWidth - el.clientWidth))
      .toBe(0);
  });
}

test('in forced-colors mode a checked box differs from an unchecked one', async ({
  page,
}) => {
  await page.emulateMedia({ forcedColors: 'active' });
  await page.setViewportSize({ width: 360, height: 740 });
  const dialog = await openDialog(page);
  const checked = await dialog
    .getByRole('checkbox', { name: 'done item' })
    .screenshot();
  const open = await dialog
    .getByRole('checkbox', { name: 'open item with a link' })
    .screenshot();
  expect(checked.equals(open)).toBe(false);
  // The drawn tick is a fixed-colour image that forced colours can't recolour,
  // so the native control (which keeps its own state mark) takes over.
  await expect(
    dialog.getByRole('checkbox', { name: 'done item' }),
  ).not.toHaveCSS('appearance', 'none');
});
