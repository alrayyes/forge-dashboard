import { render } from 'vitest-browser-svelte';
import {
  AxeBuilder,
  expect,
  type Locator,
  type Page,
  test,
} from '#lib/page/pipeline-run-output-harness.js';
import FIXTURE from '#lib/settings-page.fixture.json';
import Account from './account/+page.svelte';

// On a phone the long meta line squeezed the Revoke button down to the 44px
// tap floor, so its label touched the right edge. The button keeps its size
// and the text wraps instead.
//
// Moved from tests/revoke-button-phone.spec.ts (#5931). The token and passkey
// lists the spec made on a real server are mocked.
// https://github.com/alrayyes/forge-dashboard/issues/3188

const LONG_LABEL = 'deploy pipeline token for the staging cluster eu-west-1 x';
const CREATED = '2026-01-01T00:00:00Z';

const token = (id: string, label: string) => ({
  id,
  label,
  createdAt: CREATED,
  expiresAt: '2027-06-01T00:00:00Z',
});

const passkey = (id: string, label: string) => ({
  id,
  label,
  createdAt: CREATED,
});

// Space between the button's edge and its label, each side.
async function labelGaps(button: Locator) {
  return button.evaluate((el) => {
    const box = el.getBoundingClientRect();
    const range = document.createRange();
    range.selectNodeContents(el);
    const text = range.getBoundingClientRect();
    return {
      width: box.width,
      height: box.height,
      left: text.left - box.left,
      right: box.right - text.right,
    };
  });
}

// Re-measures until the button is laid out and `ok` holds, so a layout still
// settling on a loaded runner doesn't fail the test. A button with no box, or
// no text, never passes.
async function expectGaps(
  button: Locator,
  ok: (g: Awaited<ReturnType<typeof labelGaps>>) => boolean,
) {
  await expect
    .poll(async () => {
      const g = await labelGaps(button);
      return g.width > 0 && g.height > 0 && ok(g);
    })
    .toBe(true);
}

async function box(locator: Locator) {
  const b = await locator.boundingBox();
  if (!b) throw new Error('element has no box');
  return b;
}

// What the page's other cards ask for. The schema requires a clientId on the
// OAuth connection, which the fixture leaves out.
async function stubPage(page: Page) {
  const setup = Object.fromEntries(
    Object.entries(FIXTURE.answers['/api/v1/setup']).map(([name, part]) => [
      name,
      typeof part === 'object' && 'redirectUri' in part
        ? { clientId: '', ...part }
        : part,
    ]),
  );
  const answers: Record<string, unknown> = {
    ...FIXTURE.answers,
    '/api/v1/setup': setup,
    '/api/v1/auth/session': {
      username: 'demo-owner',
      displayName: 'Demo Owner',
      kind: 'passkey',
    },
  };
  await page.route(
    (url) => url.pathname in answers,
    (route) =>
      route.fulfill({
        json: answers[new URL(route.request().url()).pathname],
      }),
  );
}

async function open(page: Page, width: number) {
  await page.setViewportSize({ width, height: 844 });
  await stubPage(page);
  await page.route('**/api/v1/tokens', (route) =>
    route.fulfill({
      json: [token('t1', 'ci script'), token('t2', LONG_LABEL)],
    }),
  );
  await page.goto('/settings.html#integrations');
  await expect(page.locator('#api-token-list li')).toHaveCount(2);
}

const centred = (g: Awaited<ReturnType<typeof labelGaps>>) =>
  g.height >= 44 && g.width >= 63 && Math.abs(g.left - g.right) <= 1;

test.describe('Revoke button layout (#3188)', () => {
  test('at 390px every Revoke button is at least 63 x 44 with its label centred', async ({
    page,
  }) => {
    await open(page, 390);
    const buttons = page.locator('#api-token-list .btn-remove');
    await expect(buttons).toHaveCount(2);
    for (let i = 0; i < 2; i++) await expectGaps(buttons.nth(i), centred);
  });

  for (const width of [820, 1280]) {
    test(`at ${width}px the button stays 63 x 25 with 11px each side`, async ({
      page,
    }) => {
      await open(page, width);
      const buttons = page.locator('#api-token-list .btn-remove');
      await expect(buttons).toHaveCount(2);
      for (let i = 0; i < 2; i++) {
        await expectGaps(
          buttons.nth(i),
          (g) =>
            Math.abs(g.width - 63) < 0.5 &&
            Math.abs(g.height - 25) < 0.5 &&
            Math.abs(g.left - 11) <= 1 &&
            Math.abs(g.right - 11) <= 1,
        );
      }
    });
  }

  test('at 390px a passkey Remove button meets the same size and centring', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await stubPage(page);
    await page.route('**/api/v1/auth/credentials', (route) =>
      route.fulfill({
        json: [passkey('k1', 'Laptop'), passkey('k2', LONG_LABEL)],
      }),
    );
    await render(Account, {
      target: document.body.appendChild(document.createElement('main')),
    });
    await expect(page.locator('#passkey-list li')).toHaveCount(2);
    const buttons = page.locator('#passkey-list .btn-remove');
    await expect(buttons).toHaveCount(2);
    for (let i = 0; i < 2; i++) await expectGaps(buttons.nth(i), centred);
  });

  test('at 390px a very long label wraps and nothing scrolls sideways', async ({
    page,
  }) => {
    await open(page, 390);
    const item = page.locator('#api-token-list li').nth(1);
    const itemBox = await box(item);
    const metaBox = await box(item.locator('.api-token-meta'));
    const buttonBox = await box(item.locator('.btn-remove'));
    expect(metaBox.x + metaBox.width).toBeLessThanOrEqual(buttonBox.x + 1);
    expect(buttonBox.x + buttonBox.width).toBeLessThanOrEqual(
      itemBox.x + itemBox.width + 1,
    );
    await expect
      .poll(() =>
        page.evaluate(
          () => document.documentElement.scrollWidth - window.innerWidth,
        ),
      )
      .toBeLessThanOrEqual(0);
  });

  test('axe is clean on the tokens card at 390px, 820px and 1280px', async ({
    page,
  }) => {
    await open(page, 390);
    for (const width of [390, 820, 1280]) {
      await test.step(`${width}px`, async () => {
        await page.setViewportSize({ width, height: 844 });
        const results = await new AxeBuilder({ page })
          .include('#api-tokens')
          .analyze();
        expect(results.violations).toEqual([]);
      });
    }
  });
});
