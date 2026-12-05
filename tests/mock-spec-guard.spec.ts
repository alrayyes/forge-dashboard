import { expect, type Page, test } from '@playwright/test';

// Proves the mock check is on in a real run: a response that breaks the spec
// fails the test (test.fail() turns that failure into a pass, and a green run
// of the same route proves the check isn't just failing everything).
const call = (page: Page) =>
  page.evaluate(() =>
    fetch('http://localhost:1/api/version').then((r) => r.status),
  );

test.describe('mock check', () => {
  test('a mock that breaks the spec fails the test', async ({ page }) => {
    // Recording turns the check off, so the failure this expects can't happen.
    test.skip(
      !!process.env.MOCK_SPEC_RECORD,
      'the check is off while recording',
    );
    test.fail();
    await page.goto('about:blank');
    await page.route('**/api/version', (route) =>
      route.fulfill({ json: { version: 123 } }),
    );
    expect(await call(page)).toBe(200);
  });

  test('a mock that matches the spec passes', async ({ page }) => {
    await page.goto('about:blank');
    await page.route('**/api/version', (route) =>
      route.fulfill({ json: { version: '1.0.0', apiVersion: 'v1' } }),
    );
    expect(await call(page)).toBe(200);
  });
});
