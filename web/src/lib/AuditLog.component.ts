import { afterEach, expect, test } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import AuditLog from './AuditLog.svelte';

// The audit log page reading /api/v1/server-events and drawing it (#7072).

const realFetch = window.fetch;
afterEach(() => {
  window.fetch = realFetch;
});

const event = (id: number, over: Record<string, unknown> = {}) => ({
  id,
  at: new Date(Date.now() - (100 - id) * 60_000).toISOString(),
  type: 'forge_call',
  severity: 'info',
  subject: 'merge',
  actor: 'ryan',
  attrs: { repo: 'acme/widgets', number: String(id) },
  ...over,
});

// Answers each read in turn and remembers the URLs it was asked for.
function serve(...pages: unknown[]) {
  const urls: string[] = [];
  window.fetch = ((url: string) => {
    urls.push(url);
    const body = pages[Math.min(urls.length - 1, pages.length - 1)];
    return Promise.resolve(
      new Response(JSON.stringify(body), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
  }) as unknown as typeof fetch;
  return urls;
}

test('lists forge actions newest first and says Done or Failed', async () => {
  serve({
    events: [event(1), event(2, { severity: 'warn', subject: 'close' })],
    cut: false,
  });
  render(AuditLog);
  await expect.element(page.getByText('Failed')).toBeVisible();
  const rows = [...document.querySelectorAll('tbody tr:not(.day)')];
  expect(rows[0]?.textContent).toContain('Closed');
  expect(rows[1]?.textContent).toContain('Done');
});

test('asks for forge calls of the last 24 hours by default', async () => {
  const urls = serve({ events: [], cut: false });
  render(AuditLog);
  await expect.element(page.getByText('No events match.')).toBeVisible();
  expect(urls[0]).toContain('type=forge_call');
});

test('two selected groups ask for repeated subject parameters', async () => {
  const urls = serve({ events: [], cut: false });
  render(AuditLog);
  await userEvent.click(page.getByRole('checkbox', { name: 'Merging' }));
  await userEvent.click(
    page.getByRole('checkbox', { name: 'Close and reopen' }),
  );
  await expect
    .poll(
      () =>
        new URL(urls.at(-1) ?? '', 'http://x').searchParams.getAll('subject')
          .length,
    )
    .toBeGreaterThan(2);
});

test('Load older events reads with nextBefore', async () => {
  const urls = serve(
    { events: [event(5)], cut: false, nextBefore: 'tok1' },
    { events: [event(2)], cut: false },
  );
  render(AuditLog);
  await userEvent.click(
    page.getByRole('button', { name: 'Load older events' }),
  );
  await expect.poll(() => urls[1]).toContain('before=tok1');
});

test('says only the newest are shown while cut is true', async () => {
  serve({ events: [event(1)], cut: true });
  render(AuditLog);
  await expect.element(page.getByText(/only the newest/i)).toBeVisible();
});
