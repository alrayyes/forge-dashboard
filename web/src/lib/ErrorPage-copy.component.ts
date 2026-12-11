import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { page as browser } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import { dashboardRead, resetDashboardRead } from './dashboard-read.svelte.js';
import ErrorPage from './ErrorPage.svelte';

// What the error page's Copy puts on the clipboard once the failed read had a
// request id (#6937). The store is set the way the layout sets it.

beforeEach(() => {
  vi.stubGlobal(
    'fetch',
    async () =>
      new Response(JSON.stringify({ version: '9.2.9' }), { status: 200 }),
  );
});

afterEach(() => {
  resetDashboardRead();
  vi.unstubAllGlobals();
});

async function copied(): Promise<string> {
  const written: string[] = [];
  vi.stubGlobal('navigator', {
    ...navigator,
    clipboard: {
      writeText: async (t: string) => {
        written.push(t);
      },
    },
  });
  await browser.getByRole('button', { name: 'Copy error details' }).click();
  return written[0];
}

test('Copy holds the request id of the failed read', async () => {
  dashboardRead.lastError = 'The backend answered with an error (502).';
  dashboardRead.lastErrorStatus = 502;
  dashboardRead.lastErrorRequestId = 'req-42';
  await render(ErrorPage, { status: 500 });
  const text = await copied();
  expect(text).toContain('Request ID: req-42');
  expect(text).toContain('Failing call: GET /api/v1/dashboard (502)');
});

test('Copy has no request id line when the read had none', async () => {
  await render(ErrorPage, { status: 500 });
  expect(await copied()).not.toContain('Request ID');
});
