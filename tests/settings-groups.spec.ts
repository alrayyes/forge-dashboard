import AxeBuilder from '@axe-core/playwright';
import { expect, type Page } from '@playwright/test';
import { forgeHealth } from './forge-health-helper';
import { test } from './server-fixture';

// Settings is five groups, one shown at a time, the choice in the URL hash.
// https://github.com/alrayyes/forge-dashboard/issues/1680

const GROUPS = [
  {
    id: 'display',
    label: 'Display',
    cards: ['Appearance'],
    absent: ['GitHub', 'Webhooks'],
  },
  {
    id: 'connections',
    label: 'Connections',
    cards: ['GitHub', 'Forgejo'],
    absent: ['Issues', 'Appearance'],
  },
  {
    id: 'behaviour',
    label: 'Behaviour',
    cards: ['Pull request behavior', 'Issues', 'Forgejo auto-merge'],
    absent: ['GitHub', 'Webhooks'],
  },
  {
    id: 'integrations',
    label: 'Integrations and security',
    cards: ['Passkeys', 'API tokens'],
    absent: ['Issues', 'Appearance'],
  },
  {
    id: 'repositories',
    label: 'Repositories',
    cards: ['Repositories'],
    absent: ['Issues', 'Appearance', 'Passkeys'],
  },
] as const;

const cardHeading = (page: Page, name: string) =>
  page.getByRole('heading', { level: 2, name, exact: true });
const groupLink = (page: Page, label: string) =>
  page
    .getByRole('navigation', { name: 'Settings groups' })
    .getByRole('link', { name: new RegExp(`^${label}( |$)`) });

test.describe('settings groups', () => {
  test('opens on Display with no hash, and an unknown hash does the same', async ({
    page,
  }) => {
    for (const url of ['/settings.html', '/settings.html#nonsense']) {
      await page.goto(url);
      await expect(cardHeading(page, 'Appearance')).toBeVisible();
      await expect(groupLink(page, 'Display')).toHaveAttribute(
        'aria-current',
        'page',
      );
      await expect(cardHeading(page, 'GitHub')).toHaveCount(0);
    }
    await expect(page.locator('.settings-header h1')).toHaveText('Settings');
    await expect(page).toHaveTitle(/^Settings/);
  });

  test('each group shows its own cards and none of the others', async ({
    page,
  }) => {
    await page.route('**/api/v1/dashboard/stream*', (route) => route.abort());
    // The server's own answer, with the forges it would list when both are set
    // up: the Forgejo auto-merge card is drawn from what a read lists.
    await page.route('**/api/v1/dashboard*', async (route) => {
      const real = await route.fetch();
      await route.fulfill({
        response: real,
        json: {
          ...(await real.json()),
          forges: [forgeHealth('github'), forgeHealth('forgejo')],
        },
      });
    });
    await page.goto('/settings.html');
    for (const g of GROUPS) {
      await groupLink(page, g.label).click();
      await expect(page).toHaveURL(new RegExp(`#${g.id}$`));
      for (const name of g.cards) {
        await expect(cardHeading(page, name)).toBeVisible();
      }
      for (const name of g.absent) {
        await expect(cardHeading(page, name)).toHaveCount(0);
      }
      await expect(groupLink(page, g.label)).toHaveAttribute(
        'aria-current',
        'page',
      );
      await expect(
        page.locator('.settings-nav [aria-current="page"]'),
      ).toHaveCount(1);
    }
  });

  test('there is no Sharing group, and an old #sharing link opens Display', async ({
    page,
  }) => {
    await page.goto('/settings.html#sharing');
    await expect(groupLink(page, 'Display')).toHaveAttribute(
      'aria-current',
      'page',
    );
    await expect(page.getByRole('link', { name: /sharing/i })).toHaveCount(0);
    await expect(cardHeading(page, 'Shared with you')).toHaveCount(0);
  });

  // The anchor-to-group mapping is pinned in settings-groups.test.ts. This one
  // proves the scroll: the API tokens card sits below the fold at 500px high.
  test('/settings.html#api-tokens opens its group and scrolls the card into view', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 500 });
    await page.goto('/settings.html#api-tokens');
    const card = page.locator('#api-tokens');
    await expect(card).toBeVisible();
    await expect(card).toBeInViewport();
  });

  test('hashchange, back and forward move between groups', async ({ page }) => {
    await page.goto('/settings.html');
    await groupLink(page, 'Connections').click();
    await expect(cardHeading(page, 'GitHub')).toBeVisible();
    await groupLink(page, 'Behaviour').click();
    await expect(cardHeading(page, 'Issues')).toBeVisible();

    await page.goBack();
    await expect(cardHeading(page, 'GitHub')).toBeVisible();
    await expect(cardHeading(page, 'Issues')).toHaveCount(0);
    await page.goForward();
    await expect(cardHeading(page, 'Issues')).toBeVisible();

    await page.evaluate(() => {
      window.location.hash = '#api-tokens';
    });
    await expect(cardHeading(page, 'API tokens')).toBeVisible();
  });

  test('the current group is marked by a bar and bold text, not only colour', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto('/settings.html#connections');
    const current = groupLink(page, 'Connections');
    const other = groupLink(page, 'Display');
    await expect(current).toHaveAttribute('aria-current', 'page');
    await expect(other).not.toHaveAttribute('aria-current', /.*/);
    const style = (l: typeof current) =>
      l.evaluate((el) => {
        const cs = getComputedStyle(el);
        const label = getComputedStyle(el.querySelector('.label') as Element);
        return {
          bar: Number.parseFloat(cs.borderLeftWidth) > 0,
          barColour: cs.borderLeftColor,
          weight: Number(label.fontWeight),
        };
      });
    await expect
      .poll(async () => {
        const [a, b] = [await style(current), await style(other)];
        return a.weight > b.weight && a.barColour !== b.barColour;
      })
      .toBe(true);
  });

  test('Behaviour says what the closes and refs pills mean, and passes axe', async ({
    page,
  }) => {
    await page.goto('/settings.html#behaviour');
    const note = page.locator('#pill-style-hint');
    await expect(note).toBeVisible();
    await expect(note).toHaveText(
      "Pull request pills on an issue say how it is linked. A pill that starts with closes means the pull request closes the issue when it merges. One that starts with refs only references the issue and does not close it. The pop-up's Related band says which in the row's label.",
    );
    await expect(note).not.toContainText('line of its own');
    const results = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    expect(results.violations).toEqual([]);
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth,
    );
    expect(overflow).toBe(false);
  });

  test('the GitHub token help names the Dependabot alerts permission as optional', async ({
    page,
  }) => {
    await page.goto('/settings.html#connections');
    // Settings loaded means the page has hydrated.
    await expect(page.locator('#renovate-rebase-label')).toBeEnabled();
    await page
      .getByRole('button', { name: 'What does this token need?' })
      .first()
      .click();
    const hint = page.locator('#github-token-hint');
    await expect(hint).toContainText('Dependabot alerts \u2014 Read-only');
    await expect(hint).toContainText('security_events');
    await expect(hint).toContainText('Without it');
  });

  test('a token help disclosure is closed by default and toggles aria-expanded', async ({
    page,
  }) => {
    await page.goto('/settings.html#connections');
    // Settings loaded means the page has hydrated, so clicks reach handlers.
    // Settings loaded means the page has hydrated.
    await expect(page.locator('#renovate-rebase-label')).toBeEnabled();
    const toggles = page.getByRole('button', {
      name: 'What does this token need?',
    });
    await expect(toggles).toHaveCount(2);
    for (let i = 0; i < 2; i++) {
      const t = toggles.nth(i);
      const panelId = await t.getAttribute('aria-controls');
      expect(panelId).toBeTruthy();
      const panel = page.locator(`#${panelId}`);
      await expect(t).toHaveAttribute('aria-expanded', 'false');
      await expect(panel).toBeHidden();
      await t.click();
      await expect(t).toHaveAttribute('aria-expanded', 'true');
      await expect(panel).toBeVisible();
      await t.click();
      await expect(t).toHaveAttribute('aria-expanded', 'false');
      await expect(panel).toBeHidden();
    }
    await page.goto('/settings.html#integrations');
    // Settings loaded means the page has hydrated.
    await expect(page.locator('#renovate-rebase-label')).toBeEnabled();
  });

  test('unsaved edits survive switching groups', async ({ page }) => {
    await page.goto('/settings.html#connections');
    await page.locator('#github-username').fill('typed-but-unsaved');
    await groupLink(page, 'Display').click();
    await expect(page.locator('#github-username')).toBeHidden();
    await groupLink(page, 'Connections').click();
    await expect(page.locator('#github-username')).toHaveValue(
      'typed-but-unsaved',
    );
  });

  test('keyboard only: Tab reaches the group links and Enter opens a group', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto('/settings.html');
    // Nothing takes focus on load.
    expect(
      await page.evaluate(() => document.activeElement === document.body),
    ).toBe(true);
    const link = groupLink(page, 'Behaviour');
    for (let i = 0; i < 40; i++) {
      await page.keyboard.press('Tab');
      if (await link.evaluate((el) => el === document.activeElement)) break;
    }
    await expect(link).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(cardHeading(page, 'Issues')).toBeVisible();
    // No trap: Tab moves on into the cards.
    await page.keyboard.press('Tab');
    await expect(link).not.toBeFocused();
  });

  test('360px: all five groups are reachable, 44px high, with no sideways scroll', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 360, height: 740 });
    await page.goto('/settings.html');
    for (const g of GROUPS) {
      const link = groupLink(page, g.label);
      await expect(link).toBeInViewport({ ratio: 1 });
      await expect
        .poll(
          async () => {
            const box = await link.boundingBox();
            const height = box?.height ?? 0;
            const width = box?.width ?? 0;
            return { ok: height >= 44 && width >= 44, height, width };
          },
          { message: `${g.label} link size` },
        )
        .toMatchObject({ ok: true });
    }
    await groupLink(page, 'Integrations and security').click();
    await expect(cardHeading(page, 'Passkeys')).toBeVisible();
    await expect
      .poll(() =>
        page.evaluate(
          () =>
            document.documentElement.scrollWidth -
            document.documentElement.clientWidth,
        ),
      )
      .toBeLessThanOrEqual(0);
  });

  test.describe('per-card saves still work', () => {
    test('Display: choosing a theme saves it', async ({ page }) => {
      await page.goto('/settings.html#display');
      await page.getByLabel('Dark', { exact: true }).check();
      await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
      await page.reload();
      await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    });

    test('Behaviour saves as it changes, with no Save button', async ({
      page,
    }) => {
      await page.goto('/settings.html#behaviour');
      await expect(page.locator('#save-button')).toHaveCount(0);
      await page.locator('#renovate-rebase-label').fill('go');
      await page.locator('#renovate-rebase-label').press('Enter');
      await expect(page.locator('#renovate-rebase-label-status')).toHaveText(
        'Saved.',
      );
      await page.reload();
      await expect(page.locator('#renovate-rebase-label')).toHaveValue('go');
    });

    test('Connections: its own Save button saves and says so', async ({
      page,
    }) => {
      await page.goto('/settings.html#connections');
      await page.locator('#github-username').fill('conn-user');
      await page.locator('#save-connections-button').click();
      await expect(page.locator('#connections-status')).toHaveText('Saved.');
    });

    test('Integrations and security: generating an API token works', async ({
      page,
    }) => {
      await page.goto('/settings.html#api-tokens');
      await page.locator('#token-label').fill('groups-token');
      await page.getByRole('button', { name: /generate|create/i }).click();
      await expect(page.locator('#token-reveal-field')).toBeVisible();
    });
  });

  test.describe('Behaviour and Connections save apart', () => {
    test('Enter in the rebase label saves it and leaves a Connections edit unsaved', async ({
      page,
    }) => {
      await page.goto('/settings.html#connections');
      // Settings loaded means the page has hydrated.
      await expect(page.locator('#renovate-rebase-label')).toBeEnabled();
      await page.locator('#github-username').fill('unsaved-user');
      await groupLink(page, 'Behaviour').click();
      await page.locator('#renovate-rebase-label').fill('apart');
      await page.locator('#renovate-rebase-label').press('Enter');
      await expect(page.locator('#renovate-rebase-label-status')).toHaveText(
        'Saved.',
      );
      await page.reload();
      await expect(page.locator('#renovate-rebase-label')).toHaveValue('apart');
      await groupLink(page, 'Connections').click();
      await expect(page.locator('#github-username')).not.toHaveValue(
        'unsaved-user',
      );
    });

    test('the Save bar names the edit, has Discard, and passes axe at 360px, light and dark', async ({
      page,
    }) => {
      await page.setViewportSize({ width: 360, height: 800 });
      await page.goto('/settings.html#connections');
      await expect(page.locator('#renovate-rebase-label')).toBeEnabled();
      await expect(page.locator('#connections-save-bar')).toHaveCount(0);
      await page.locator('#github-username').fill('bar-user');
      const bar = page.locator('#connections-save-bar');
      await expect(bar).toContainText('GitHub username');
      for (const scheme of ['light', 'dark'] as const) {
        await page.emulateMedia({ colorScheme: scheme });
        const results = await new AxeBuilder({ page }).analyze();
        expect(results.violations, scheme).toEqual([]);
        expect(
          await page.evaluate(
            () => document.documentElement.scrollWidth > window.innerWidth,
          ),
          scheme,
        ).toBe(false);
      }
      await page.getByRole('button', { name: 'Discard' }).click();
      await expect(bar).toHaveCount(0);
      await expect(page.locator('#github-username')).not.toHaveValue(
        'bar-user',
      );
    });

    test('Enter in a Connections field saves Connections', async ({ page }) => {
      await page.goto('/settings.html#connections');
      // Settings loaded means the page has hydrated.
      await expect(page.locator('#renovate-rebase-label')).toBeEnabled();
      await page.locator('#github-username').fill('enter-user');
      await page.locator('#github-username').press('Enter');
      await expect(page.locator('#connections-status')).toHaveText('Saved.');
    });
  });

  test(`axe passes in every group, light and dark, every width`, async ({
    page,
  }) => {
    // Five passes over five groups, each scanned twice.
    test.setTimeout(90_000);
    for (const scheme of ['light', 'dark'] as const) {
      for (const width of [1280, 360]) {
        await test.step(`${scheme} ${width}px`, async () => {
          await page.emulateMedia({ colorScheme: scheme });

          await page.setViewportSize({ width, height: 900 });

          for (const g of GROUPS) {
            await page.goto(`/settings.html#${g.id}`);
            // A hash change is not a load: reload so the help a previous
            // pass opened is closed again.
            await page.reload();
            await expect(cardHeading(page, g.cards[0])).toBeVisible();
            const results = await new AxeBuilder({ page })
              .withTags([
                'wcag2a',
                'wcag2aa',
                'wcag21a',
                'wcag21aa',
                'wcag22aa',
              ])
              .analyze();
            // Help opened as well: its text and chevron are part of the page.
            const toggles = page.locator('.disclosure-toggle:visible');
            for (let i = 0; i < (await toggles.count()); i++) {
              await toggles.nth(i).click();
            }
            const opened = await new AxeBuilder({ page })
              .withTags([
                'wcag2a',
                'wcag2aa',
                'wcag21a',
                'wcag21aa',
                'wcag22aa',
              ])
              .analyze();
            expect
              .soft(
                opened.violations,
                `${g.id} (help open): ${opened.violations.map((v) => v.id).join(', ')}`,
              )
              .toEqual([]);
            expect
              .soft(
                results.violations,
                `${g.id}: ${results.violations.map((v) => v.id).join(', ')}`,
              )
              .toEqual([]);
          }
        });
      }
    }
  });
});

// On a phone the Save bar stays in view while a Connections field is edited,
// above the bottom tab bar rather than behind it (#6206).
for (const width of [320, 390, 421, 760]) {
  test(`the Connections Save bar stays in view above the bottom nav on a phone, ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 800 });
    await page.goto('/settings.html#connections');
    await expect(page.locator('#renovate-rebase-label')).toBeEnabled();
    await page.locator('#github-username').fill('typed-not-saved');
    const bar = page.locator('#connections-save-bar');
    await expect(bar).toBeVisible();
    await expect(bar).toBeInViewport({ ratio: 1 });
    const barBox = await bar.boundingBox();
    const navBox = await page.locator('.bottom-nav').boundingBox();
    expect(barBox).not.toBeNull();
    expect(navBox).not.toBeNull();
    expect(barBox!.y + barBox!.height).toBeLessThanOrEqual(navBox!.y);
    // Its buttons are still the way to save or discard.
    await expect(bar.getByRole('button', { name: 'Save' })).toBeVisible();
    await bar.getByRole('button', { name: 'Discard' }).click();
    await expect(bar).toHaveCount(0);
  });
}

// Tab scrolls a control in only as far as the page's scroll padding, so with
// the bar held above the bottom nav the padding has to clear the bar too
// (WCAG 2.2 SC 2.4.11). This needs a real browser: the result is scroll and
// layout geometry (scroll-padding, fixed boxes, where Tab's scroll
// stops), which jsdom and unit tests do not compute. The field is placed
// straddling the padded edge, because a field that starts fully off-screen is
// centred by the browser and the padding never decides its position (#6891).
test('tabbing to a lower Connections field leaves it clear of the Save bar on a phone', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 320 });
  await page.goto('/settings.html#connections');
  await expect(page.locator('#renovate-rebase-label')).toBeEnabled();
  await page.locator('#github-username').fill('typed-not-saved');
  const bar = page.locator('#connections-save-bar');
  await expect(bar).toBeVisible();
  // The page's scroll padding takes the bar's height from a custom property
  // the page sets after the bar appears. Tab before that and it scrolls
  // with the old padding, which leaves the field behind the bar.
  await expect
    .poll(() =>
      page.evaluate(() => {
        const height = document.querySelector<HTMLElement>(
          '#connections-save-bar',
        )?.parentElement?.offsetHeight;
        const set =
          document.documentElement.style.getPropertyValue('--save-bar-h');
        return height ? set === `${height}px` : false;
      }),
    )
    .toBe(true);
  // The field just below the fold, the one before it focused: Tab scrolls
  // the next field in from below.
  await page.evaluate(() => {
    const next = document.querySelector<HTMLElement>('#forgejo-token');
    const prev = document.querySelector<HTMLElement>('#forgejo-url');
    if (!next || !prev) throw new Error('fields missing');
    prev.focus({ preventScroll: true });
    // Leave the field straddling the padded edge: its top inside the
    // scrollport, its bottom under the padding. Tab then scrolls the least
    // that clears it, so the padding decides where it stops.
    const padding = parseFloat(
      getComputedStyle(document.documentElement).scrollPaddingBottom,
    );
    const edge = innerHeight - padding;
    window.scrollBy(0, next.getBoundingClientRect().top - (edge - 10));
  });
  await page.keyboard.press('Tab');
  // Tab's scroll is still moving when press() returns, so wait until the
  // field and the bar hold the same position across two reads in a row
  // before comparing them. The assertion itself stays as strict as before.
  const read = () =>
    page.evaluate(() => {
      const f = document.activeElement?.getBoundingClientRect();
      const b = document
        .querySelector('#connections-save-bar')
        ?.getBoundingClientRect();
      return f && b ? { fieldBottom: f.bottom, barY: b.y } : null;
    });
  let last: string | undefined;
  await expect
    .poll(async () => {
      const now = JSON.stringify(await read());
      const settled = now !== 'null' && now === last;
      last = now;
      return settled;
    })
    .toBe(true);
  const settled = await read();
  expect(settled).not.toBeNull();
  // The padding keeps a 12px gap above the bar. Asking for 11 (a pixel of
  // rounding) fails when the padding is 4px short.
  expect(
    (settled?.barY ?? -1) - (settled?.fieldBottom ?? 0),
  ).toBeGreaterThanOrEqual(11);
});
