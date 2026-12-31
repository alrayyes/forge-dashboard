import AxeBuilder from '@axe-core/playwright';
import { expect } from '@playwright/test';
import { test } from './server-fixture';

// One h1 per signed-in page, the page's own, with the content in <main> (#6124).
// Only the assembled page can show this: the layout and the page each add
// headings.
// https://www.w3.org/WAI/tutorials/page-structure/headings/
const PAGES = [
  ['/', 'Main branches'],
  ['/pull-requests.html', 'Pull requests'],
  ['/releases.html', 'Waiting to ship'],
  ['/bots.html', 'Bots'],
  ['/issues.html', 'Issues'],
  ['/milestones.html', 'Milestones'],
  ['/insights.html', 'Insights'],
  ['/settings.html', 'Settings'],
  ['/changelog.html', 'Release history'],
  ['/privacy.html', 'Privacy'],
  ['/disclaimer.html', 'Disclaimer'],
] as const;

for (const [path, heading] of PAGES) {
  test(`${path} has one h1, its own, inside main`, { tag: '@smoke' }, async ({
    page,
  }) => {
    await page.goto(path);

    await expect(page.getByRole('main')).toHaveCount(1);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(heading);
    await expect(
      page.getByRole('main').getByRole('heading', { level: 1 }),
    ).toHaveCount(1);
    await expect(
      page.getByRole('link', { name: 'Forge Board home' }),
    ).toHaveText('Forge Board');

    const results = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    expect(results.violations).toEqual([]);
  });
}
