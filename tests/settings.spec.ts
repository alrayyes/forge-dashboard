import AxeBuilder from '@axe-core/playwright';
import { expect, type Page } from '@playwright/test';
import { dashboardBody } from './dashboard-body-helper';
import { forgeHealth } from './forge-health-helper';
import {
  branchFields,
  countFields,
  mainBranchPageFor,
} from './nav-counts-helper';
import { test } from './server-fixture';
import { addVirtualAuthenticator } from './webauthn-helper';

test.describe('settings page', () => {
  test.beforeEach(async ({ page }) => {
    await addVirtualAuthenticator(page);
  });

  // #1135: Lighthouse fails the page when under 60% of its text is 12px or
  // larger, and settings was at 43%. Nothing visible may be under 12px.
  test('no visible text on the page is under 12px', async ({ page }) => {
    // With counts on the nav, so the pills (11px, on a phone 10px) are in the
    // page the check reads, and the exemption below is what lets them pass.
    await page.route('**/api/v1/dashboard*', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(
          dashboardBody({
            generatedAt: new Date().toISOString(),
            forges: [forgeHealth('github')],
            pullRequests: [],
            issues: [],
            ...countFields({
              pullRequests: { total: 27, failed: 5 },
              issues: { total: 9 },
              releases: { total: 2, failed: 0 },
              bots: { total: 14, failed: 1 },
            }),
            ...branchFields(mainBranchPageFor(12, 3)),
          }),
        ),
      }),
    );
    for (const group of [
      'display',
      'connections',
      'behaviour',
      'integrations',
    ]) {
      await page.goto(`/settings.html#${group}`);
      await expect(page.locator('.app-nav .nav-pills').first()).toBeVisible();
      await expect(page.locator(`#${group}`)).toBeVisible();
      await expect
        .poll(() => smallTextOnPage(page), { message: group })
        .toEqual([]);
    }
    await page.goto('/account.html');
    await expect(page.locator('#passkey-list li')).toHaveCount(1);
    await expect
      .poll(() => smallTextOnPage(page), { message: 'account' })
      .toEqual([]);
  });

  async function smallTextOnPage(page: Page): Promise<string[]> {
    return page.evaluate(() => {
      const found: string[] = [];
      const walker = document.createTreeWalker(
        document.body,
        NodeFilter.SHOW_TEXT,
      );
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const el = node.parentElement;
        if (!el || !node.textContent?.trim()) continue;
        // The nav's count pills are numbers in a small pill (aria-hidden: the
        // link's name says them), not running text.
        if (el.closest('script, style, [hidden], .nav-pills')) continue;
        if (!el.checkVisibility()) continue;
        const style = getComputedStyle(el);
        if (parseFloat(style.fontSize) < 12)
          found.push(
            `${el.tagName.toLowerCase()}.${el.className} ${style.fontSize}`,
          );
      }
      return found;
    });
  }

  test.describe('theme control (#352)', () => {
    test('defaults to System, with no theme applied', async ({ page }) => {
      await page.goto('/settings.html#display');
      await expect(page.locator('#display')).toBeVisible();

      await expect(
        page.locator('.theme-segmented input[value=""]'),
      ).toBeChecked();
      await expect(page.locator('html')).not.toHaveAttribute('data-theme');
    });

    test('choosing Dark applies immediately, with no Save step', async ({
      page,
    }) => {
      await page.goto('/settings.html#display');

      await page.click('.theme-segmented label:has-text("Dark")');
      await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
      await expect(
        page.locator('.theme-segmented input[value="dark"]'),
      ).toBeChecked();
    });

    // #529: the real race wasn't a slow assertion — it's that
    // selectTheme's own PUT (web/src/routes/(app)/settings/+page.svelte)
    // fires and forgets, so a reload issued before it lands can beat it
    // to the server. The root layout's syncThemeFromServer then runs on
    // the fresh page's mount, GETs the still-unsaved (stale) theme, finds
    // it disagrees with the cookie the pre-paint script just applied, and "reconciles"
    // by overwriting the cookie and clearing data-theme back out — a
    // permanent wrong value, not a slow-to-arrive correct one, so no
    // amount of extra timeout on the later assertion would have fixed it
    // reliably. Waiting for the PUT's own response before reloading is
    // what actually closes the race.
    test('a choice survives a reload and following to another page', async ({
      page,
    }) => {
      await page.goto('/settings.html#display');
      await Promise.all([
        page.waitForResponse(
          (res) =>
            res.url().includes('/api/v1/settings/theme') &&
            res.request().method() === 'PUT',
        ),
        page.click('.theme-segmented label:has-text("Dark")'),
      ]);
      await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');

      await page.reload();
      await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
      await expect(
        page.locator('.theme-segmented input[value="dark"]'),
      ).toBeChecked();

      await page.goto('/');
      await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    });

    // #548: unlike the race above, this one isn't closed by awaiting the
    // PUT before reloading — a real user's reload doesn't know to wait.
    // The save is held here so its own then/catch/finally never run in
    // this tab at all before the reload, and the reload's own GET
    // (syncThemeFromServer, web/src/lib/theme.ts) is left seeing the
    // still-unsaved server value, the exact "hadn't landed yet" state
    // the ticket describes — deterministic, not a race against real
    // network timing.
    test('a choice survives a reload that outraces its own save', async ({
      page,
    }) => {
      await page.goto('/settings.html#display');

      let releasePut: () => void = () => {};
      const putHeld = new Promise<void>((resolve) => {
        releasePut = resolve;
      });
      let firstPutIntercepted = false;
      await page.route('**/api/v1/settings/theme', async (route) => {
        if (route.request().method() === 'PUT' && !firstPutIntercepted) {
          firstPutIntercepted = true;
          await putHeld;
          try {
            await route.abort();
          } catch {
            /* the tab that made this request already navigated away */
          }
          return;
        }
        await route.continue();
      });

      await page.click('.theme-segmented label:has-text("Dark")');
      await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');

      await page.reload();
      await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
      await expect(
        page.locator('.theme-segmented input[value="dark"]'),
      ).toBeChecked();

      releasePut();

      // Not just displayed correctly on this load — the save needs to
      // actually land server-side too, or the very next real reload
      // would revert it right back.
      await expect(async () => {
        const res = await page.request.get('/api/v1/settings/theme');
        expect((await res.json()).theme).toBe('dark');
      }).toPass();
    });

    // #7289: the page is prerendered, so the control shows before its handler
    // is attached. The app's scripts are held to make that window certain.
    test('a choice made before the page has wired up the control applies', async ({
      page,
    }) => {
      let release: () => void = () => {};
      const held = new Promise<void>((resolve) => {
        release = resolve;
      });
      await page.route('**/_app/immutable/**/*.js', async (route) => {
        await held;
        await route.continue();
      });
      await page.goto('/settings.html#display', { waitUntil: 'commit' });
      await page.click('.theme-segmented label:has-text("Dark")');
      release();

      await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
      await expect(
        page.locator('.theme-segmented input[value="dark"]'),
      ).toBeChecked();
      await expect(async () => {
        const res = await page.request.get('/api/v1/settings/theme');
        expect((await res.json()).theme).toBe('dark');
      }).toPass();
    });

    // #7289: the same window with a theme already saved. The reads made on
    // load answer with that old theme, after the pick has been saved.
    for (const { saved, label, value } of [
      { saved: 'dark', label: 'Light', value: 'light' },
      { saved: 'light', label: 'Dark', value: 'dark' },
      { saved: 'dark', label: 'System', value: '' },
    ]) {
      test(`with ${saved} saved, ${label} picked before the page is wired up applies`, async ({
        page,
        context,
        baseURL,
      }) => {
        await page.request.put('/api/v1/settings/theme', {
          data: { theme: saved },
        });
        await context.addCookies([
          { name: 'forge-board-theme', value: saved, url: baseURL },
        ]);
        let release: () => void = () => {};
        const held = new Promise<void>((resolve) => {
          release = resolve;
        });
        await page.route('**/_app/immutable/**/*.js', async (route) => {
          await held;
          await route.continue();
        });
        let answerReads: () => void = () => {};
        const saveAnswered = new Promise<void>((resolve) => {
          answerReads = resolve;
        });
        const puts: unknown[] = [];
        page.on('request', (req) => {
          if (req.method() === 'PUT') puts.push(req.postDataJSON());
        });
        page.on('response', (res) => {
          if (res.request().method() === 'PUT') answerReads();
        });
        for (const url of ['**/api/v1/settings/theme', '**/api/v1/settings']) {
          await page.route(url, async (route) => {
            if (route.request().method() !== 'GET') return route.continue();
            const response = await route.fetch();
            const body = await response.json();
            await saveAnswered;
            await route.fulfill({
              response,
              json: { ...body, theme: saved },
            });
          });
        }
        await page.goto('/settings.html#display', { waitUntil: 'commit' });
        await page.click(`.theme-segmented label:has-text("${label}")`);
        const settingsRead = page.waitForResponse(
          (res) => new URL(res.url()).pathname === '/api/v1/settings',
        );
        release();
        await settingsRead;
        // The settings answer has been applied once its fields are on.
        await expect(page.locator('#renovate-rebase-label')).toBeEnabled();

        await expect(
          page.locator(`.theme-segmented input[value="${value}"]`),
        ).toBeChecked();
        await expect
          .poll(() => page.locator('html').getAttribute('data-theme'))
          .toBe(value || null);
        const res = await page.request.get('/api/v1/settings/theme');
        expect((await res.json()).theme).toBe(value);
        expect(puts).toEqual([{ theme: value }]);
      });
    }

    // #7289: the reads made on load answer with what was saved before the
    // pick, and can arrive after the pick has been saved.
    test('a load still in flight does not undo a choice made during it', async ({
      page,
    }) => {
      let release: () => void = () => {};
      const held = new Promise<void>((resolve) => {
        release = resolve;
      });
      let read = 0;
      let answered = 0;
      for (const url of ['**/api/v1/settings/theme', '**/api/v1/settings']) {
        await page.route(url, async (route) => {
          if (route.request().method() !== 'GET') return route.continue();
          const response = await route.fetch();
          read++;
          await held;
          await route.fulfill({ response });
          answered++;
        });
      }
      await page.goto('/settings.html#display');
      await expect.poll(() => read).toBeGreaterThanOrEqual(2);
      await Promise.all([
        page.waitForResponse(
          (res) =>
            res.url().includes('/api/v1/settings/theme') &&
            res.request().method() === 'PUT',
        ),
        page.click('.theme-segmented label:has-text("Dark")'),
      ]);
      release();
      await expect.poll(() => answered === read).toBe(true);
      // The settings answer has been applied once its fields are on.
      await expect(page.locator('#renovate-rebase-label')).toBeEnabled();

      await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
      await expect(
        page.locator('.theme-segmented input[value="dark"]'),
      ).toBeChecked();
    });

    test('switching back to Light removes the dark attribute', async ({
      page,
    }) => {
      await page.goto('/settings.html#display');
      await page.click('.theme-segmented label:has-text("Dark")');
      await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');

      await page.click('.theme-segmented label:has-text("Light")');
      await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
    });
  });

  test('the header settings link reaches the settings page', async ({
    page,
  }) => {
    await page.goto('/pull-requests.html');
    await page.locator('#account-button').click();
    await page.locator('.account-panel a[href="/settings.html"]').click();
    await expect(page).toHaveURL(/\/settings\.html$/);
    await expect(page.locator('.settings-header h1')).toHaveText('Settings');
  });

  test('saved settings persist across a reload', async ({ page }) => {
    await page.goto('/settings.html#connections');

    await page.fill('#forgejo-url', 'https://git.example.com');
    await page.click('#save-connections-button');

    await expect(page.locator('#connections-status')).toHaveText('Saved.');

    await page.reload();

    await expect(page.locator('#forgejo-url')).toHaveValue(
      'https://git.example.com',
    );
  });

  test('the Renovate rebase label persists across a reload', async ({
    page,
  }) => {
    await page.goto('/settings.html#behaviour');

    await expect(page.locator('#renovate-rebase-label-field')).toBeVisible();
    await page.fill('#renovate-rebase-label', 'retry');
    await page.press('#renovate-rebase-label', 'Enter');

    await expect(page.locator('#renovate-rebase-label-status')).toHaveText(
      'Saved.',
    );

    await page.reload();

    await expect(page.locator('#renovate-rebase-label-field')).toBeVisible();
    await expect(page.locator('#renovate-rebase-label')).toHaveValue('retry');
  });

  // #810: the server decides what a valid save is and names the field it
  // refused (`field`); the page sends the save and shows the answer.
  test('a Forgejo address with a query string is refused by the server, which names the field', async ({
    page,
  }) => {
    await page.goto('/settings.html#connections');

    await page.fill('#forgejo-url', 'https://git.example.com/?page=1');
    const [saveRequest] = await Promise.all([
      page.waitForRequest(
        (r) => r.url().endsWith('/api/v1/settings') && r.method() === 'PUT',
      ),
      page.click('#save-connections-button'),
    ]);
    expect(saveRequest).toBeTruthy();

    await expect(page.locator('#connections-status')).toContainText(
      /must not contain a query string or fragment/,
    );
    await expect(page.locator('#forgejo-url')).toBeFocused();

    await page.reload();
    await expect(page.locator('#forgejo-url')).toHaveValue('', {
      timeout: 5000,
    });
  });

  test.describe('API tokens', () => {
    test('no tokens yet shows the empty state, not a blank list', async ({
      page,
    }) => {
      await page.goto('/settings.html#integrations');

      await expect(page.locator('#api-token-empty')).toBeVisible();
      await expect(page.locator('#api-token-list li')).toHaveCount(0);
    });

    test('generating a token reveals it once, and lists it without the raw value', async ({
      page,
    }) => {
      await page.goto('/settings.html#integrations');

      await page.fill('#token-label', 'ci script');
      await page.click('#token-form button[type="submit"]');

      await expect(page.locator('#token-status')).toHaveText(
        'Generated "ci script".',
      );
      const reveal = page.locator('#token-reveal-value');
      await expect(page.locator('#token-reveal-field')).toBeVisible();
      const rawToken = await reveal.inputValue();
      expect(rawToken).toMatch(/^fdb_/);

      const item = page.locator('#api-token-list li').first();
      await expect(item).toContainText('ci script');
      await expect(item).not.toContainText(rawToken);
      await expect(page.locator('#api-token-empty')).toBeHidden();
    });

    test.describe('expiration (#356)', () => {
      test('30 days is pre-selected, and there is no "never expires" option', async ({
        page,
      }) => {
        await page.goto('/settings.html#integrations');

        await expect(page.locator('#token-expiry-preset')).toHaveValue('30');
        const optionValues = await page
          .locator('#token-expiry-preset option')
          .evaluateAll((opts) =>
            opts.map((o) => (o as HTMLOptionElement).value),
          );
        expect(optionValues).toEqual(['7', '30', '60', '90', 'custom']);
      });

      test('generating with the default 30-day preset shows an expiration date on the listed token', async ({
        page,
      }) => {
        await page.goto('/settings.html#integrations');

        await page.fill('#token-label', 'ci script');
        await page.click('#token-form button[type="submit"]');

        const item = page.locator('#api-token-list li').first();
        await expect(item).toContainText('Expires');
      });

      test('picking a preset other than 30 still creates and lists the token', async ({
        page,
      }) => {
        await page.goto('/settings.html#integrations');

        await page.selectOption('#token-expiry-preset', '90');
        await page.fill('#token-label', 'ci script');
        await page.click('#token-form button[type="submit"]');

        await expect(page.locator('#token-reveal-field')).toBeVisible();
        await expect(page.locator('#api-token-list li')).toHaveCount(1);
      });

      test('choosing "Custom date…" reveals a date field capped at 366 days out, and requires a value before submitting', async ({
        page,
      }) => {
        await page.goto('/settings.html#integrations');
        await expect(page.locator('#token-expiry-custom-date')).toHaveCount(0);

        await page.selectOption('#token-expiry-preset', 'custom');

        const dateField = page.locator('#token-expiry-custom-date');
        await expect(dateField).toBeVisible();
        await expect(dateField).toHaveAttribute('required', '');
        const max = await dateField.getAttribute('max');
        const min = await dateField.getAttribute('min');
        const daysOut = Math.round(
          (new Date(max ?? '').getTime() - new Date(min ?? '').getTime()) /
            (24 * 60 * 60 * 1000),
        );
        expect(daysOut).toBe(365); // min is tomorrow, max is 366 days from today

        await page.fill('#token-label', 'ci script');
        await page.click('#token-form button[type="submit"]');

        // The native date input's own required attribute blocks the
        // form submit entirely — nothing reaches submitGenerateToken,
        // so no request goes out and no status message appears.
        await expect(page.locator('#token-reveal-field')).toBeHidden();
      });

      test('a custom date within range creates and lists the token', async ({
        page,
      }) => {
        await page.goto('/settings.html#integrations');

        await page.selectOption('#token-expiry-preset', 'custom');
        const inTwoWeeks = new Date(Date.now() + 14 * 24 * 60 * 60 * 1000)
          .toISOString()
          .slice(0, 10);
        await page.fill('#token-expiry-custom-date', inTwoWeeks);
        await page.fill('#token-label', 'ci script');
        await page.click('#token-form button[type="submit"]');

        await expect(page.locator('#token-reveal-field')).toBeVisible();
        const item = page.locator('#api-token-list li').first();
        await expect(item).toContainText('Expires');
      });
    });

    test('reloading no longer shows the raw token, only its metadata', async ({
      page,
    }) => {
      await page.goto('/settings.html#integrations');
      await page.fill('#token-label', 'ci script');
      await page.click('#token-form button[type="submit"]');
      await expect(page.locator('#token-reveal-field')).toBeVisible();

      await page.reload();

      await expect(page.locator('#token-reveal-field')).toBeHidden();
      await expect(page.locator('#api-token-list li').first()).toContainText(
        'ci script',
      );
    });

    // That a revoked token stops authenticating, and that a live one does,
    // is the server's: internal/api/tokens_test.go, the Bearer and Delete tests.
    test('revoking a token removes it from the list', async ({ page }) => {
      await page.goto('/settings.html#integrations');
      await page.fill('#token-label', 'ci script');
      await page.click('#token-form button[type="submit"]');
      await expect(page.locator('#token-reveal-field')).toBeVisible();
      await expect(page.locator('#api-token-list li')).toHaveCount(1);

      await page.click('#api-token-list button.btn-remove');

      await expect(page.locator('#token-status')).toHaveText('Revoked.');
      await expect(page.locator('#api-token-list li')).toHaveCount(0);
      await expect(page.locator('#api-token-empty')).toBeVisible();
    });

    test('copying the revealed token confirms it in the token status line', async ({
      page,
      context,
    }) => {
      await context.grantPermissions(['clipboard-read', 'clipboard-write']);
      await page.goto('/settings.html#integrations');
      await page.fill('#token-label', 'ci script');
      await page.click('#token-form button[type="submit"]');
      await expect(page.locator('#token-reveal-field')).toBeVisible();

      const copy = page.getByRole('button', { name: 'Copy token' });
      await expect(copy).toHaveText('Copy token');
      await copy.click();

      await expect(page.locator('#token-status')).toHaveText('Copied.');
      const clipboardText = await page.evaluate(() =>
        navigator.clipboard.readText(),
      );
      const expected = await page.locator('#token-reveal-value').inputValue();
      expect(clipboardText).toBe(expected);
    });
  });

  test('has no axe-core violations at desktop width', async ({ page }) => {
    await page.goto('/settings.html');

    const results = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();

    expect(results.violations).toEqual([]);
  });

  // One scan for the whole Integrations group (#1381): the fixture shows
  // everything its former one-off scans covered at once. That is
  // a freshly revealed token that is also
  // listed, and the custom expiry date field.
  test('has no axe-core violations on Integrations with every section populated', async ({
    page,
  }) => {
    await page.route('**/api/v1/dashboard*', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(
          dashboardBody({
            generatedAt: new Date().toISOString(),
            forges: [],
            pullRequests: [],
            issues: [],
            repos: [
              { forge: 'github', fullName: 'alrayyes/a', hasWebhook: true },
              { forge: 'github', fullName: 'alrayyes/b', hasWebhook: false },
              { forge: 'forgejo', fullName: 'alrayyes/c', hasWebhook: false },
            ],
          }),
        ),
      }),
    );
    await page.goto('/settings.html#integrations');

    await page.fill('#token-label', 'ci script');
    await page.click('#token-form button[type="submit"]');
    await expect(page.locator('#token-reveal-field')).toBeVisible();
    await expect(page.locator('#api-token-list li')).toHaveCount(1);

    await page.selectOption('#token-expiry-preset', 'custom');
    await expect(page.locator('#token-expiry-custom-date')).toBeVisible();

    const results = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    expect(results.violations).toEqual([]);
  });

  test('has no axe-core violations and no horizontal scroll at phone width', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/settings.html');

    const results = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    expect(results.violations).toEqual([]);

    const scrollWidth = await page.evaluate(
      () => document.documentElement.scrollWidth,
    );
    const clientWidth = await page.evaluate(
      () => document.documentElement.clientWidth,
    );
    expect(scrollWidth).toBeLessThanOrEqual(clientWidth);
  });
});
