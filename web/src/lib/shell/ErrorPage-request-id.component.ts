import { afterEach, expect, test, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import {
  dashboardRead,
  resetDashboardRead,
} from '../data/dashboard-read.svelte.js';
import {
  resetFailedRequestId,
  traceFailedResponses,
} from '../data/failed-response';
import ErrorPage from './ErrorPage.svelte';

// The request id on the page itself, so a screenshot can be matched to a log
// line (#8174). Copy holds it too (ErrorPage-copy.component.ts).

afterEach(() => {
  resetDashboardRead();
  resetFailedRequestId();
  vi.unstubAllGlobals();
});

test('shows the request id of the failed read', async () => {
  dashboardRead.lastError = 'The backend answered with an error (502).';
  dashboardRead.lastErrorStatus = 502;
  dashboardRead.lastErrorRequestId = 'req-42';
  const screen = await render(ErrorPage, { status: 500 });
  await expect.element(screen.getByText('Request ID: req-42')).toBeVisible();
});

test('shows the request id of another failed API answer', async () => {
  const target = {
    fetch: (async () => {
      const res = new Response('{}', {
        status: 500,
        headers: { 'X-Request-Id': 'req-77' },
      });
      Object.defineProperty(res, 'url', {
        value: 'https://board.example/api/v1/pull-requests',
      });
      return res;
    }) as unknown as typeof fetch,
  };
  traceFailedResponses(target);
  await target.fetch('/api/v1/pull-requests');
  const screen = await render(ErrorPage, { status: 500 });
  await expect.element(screen.getByText('Request ID: req-77')).toBeVisible();
});

test('shows no request id line when the server sent none', async () => {
  const screen = await render(ErrorPage, { status: 500 });
  await expect.element(screen.getByText('Request ID')).not.toBeInTheDocument();
});

test('a 404 page shows none', async () => {
  dashboardRead.lastError = 'x';
  dashboardRead.lastErrorStatus = 502;
  dashboardRead.lastErrorRequestId = 'req-42';
  const screen = await render(ErrorPage, { status: 404 });
  await expect.element(screen.getByText('Request ID')).not.toBeInTheDocument();
});
