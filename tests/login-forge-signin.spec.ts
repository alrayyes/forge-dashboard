import AxeBuilder from '@axe-core/playwright';
import { expect, test } from './server-fixture';

// The forge buttons and an error banner on the real login page, built and
// served. What each button and code says is proved lower down (unit and
// component tests); this is the one thing they can't see: the page as the
// built app draws it, with its own CSS in dark mode, at phone, tablet and
// desktop widths, with a forge on offer and with none, scrolling nowhere and
// clean under axe. The component tests cover every width in light.

const methods = {
  passkey: true,
  registrationOpen: false,
  oauth: [
    { forge: 'github', label: 'GitHub', icon: 'github' },
    { forge: 'forgejo', label: 'Forgejo', icon: 'forgejo' },
  ],
};

const widths = [
  { width: 390, height: 844 },
  { width: 768, height: 1024 },
  { width: 1280, height: 800 },
];

test.describe('login with a connected forge', () => {
  test.beforeEach(async ({ context, page }) => {
    await context.clearCookies();
    await page.route('**/api/v1/auth/methods', (route) =>
      route.fulfill({ json: methods }),
    );
  });

  for (const scheme of ['dark'] as const) {
    for (const size of widths) {
      test(`two forges and an error fit and pass axe at ${size.width}px, ${scheme}`, async ({
        page,
      }) => {
        await page.emulateMedia({ colorScheme: scheme });
        await page.setViewportSize(size);
        await page.goto('/login.html?error=not_linked&forge=github');

        await expect(
          page.getByRole('button', { name: 'Sign in with GitHub' }),
        ).toBeVisible();
        await expect(
          page.getByRole('button', { name: 'Sign in with Forgejo' }),
        ).toBeVisible();
        const alert = page.getByRole('alert');
        await expect(alert).toContainText("That account isn't linked");
        await expect(alert).toBeFocused();

        const results = await new AxeBuilder({ page })
          .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
          .analyze();
        expect(results.violations).toEqual([]);

        const fits = await page.evaluate(() => {
          const root = document.documentElement;
          return {
            across: root.scrollWidth <= root.clientWidth,
            down: root.scrollHeight <= root.clientHeight,
          };
        });
        expect(fits.across).toBe(true);
        // The ticket asks for no scroll at all; the phone card with two
        // buttons and an alert is the tightest.
        expect(fits.down).toBe(true);
      });
    }
  }
});

test.describe('login with no connected forge', () => {
  test.beforeEach(async ({ context, page }) => {
    await context.clearCookies();
    await page.route('**/api/v1/auth/methods', (route) =>
      route.fulfill({ json: { ...methods, oauth: [] } }),
    );
  });

  for (const size of widths) {
    test(`the passkey card alone fits and passes axe at ${size.width}px, dark`, async ({
      page,
    }) => {
      await page.emulateMedia({ colorScheme: 'dark' });
      await page.setViewportSize(size);
      const answered = page.waitForResponse('**/api/v1/auth/methods');
      await page.goto('/login.html');
      await answered;

      await expect(
        page.getByRole('heading', {
          level: 1,
          name: 'Sign in to Forge Board',
        }),
      ).toBeVisible();
      await expect(page.getByRole('separator')).toHaveCount(0);
      await expect(
        page.getByRole('button', { name: /^Sign in with (?!a passkey)/ }),
      ).toHaveCount(0);

      const results = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
        .analyze();
      expect(results.violations).toEqual([]);

      const fits = await page.evaluate(() => {
        const root = document.documentElement;
        return (
          root.scrollWidth <= root.clientWidth &&
          root.scrollHeight <= root.clientHeight
        );
      });
      expect(fits).toBe(true);
    });
  }
});
