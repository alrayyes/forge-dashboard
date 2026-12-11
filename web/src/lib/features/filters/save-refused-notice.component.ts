import { afterEach, expect, test, vi } from 'vitest';
import { page } from 'vitest/browser';
import { showRefusedNotice } from './persistence';

// The notice is built by persistence.ts (DOM), so this drives the real one and
// reads what its Copy writes (#6937).

afterEach(() => {
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

function clipboard() {
  const written: string[] = [];
  vi.stubGlobal('navigator', {
    ...navigator,
    clipboard: {
      writeText: async (t: string) => {
        written.push(t);
      },
    },
  });
  return written;
}

test('Copy holds the route, the status and the time, and nothing else', async () => {
  const written = clipboard();
  document.cookie = 'forge-board-filters=label%3Dprivate; path=/';
  showRefusedNotice(403);

  await page.getByRole('button', { name: 'Copy error details' }).click();

  expect(written).toHaveLength(1);
  const lines = written[0].split('\n');
  expect(lines.slice(0, 3)).toEqual([
    'Filters were not saved on the server',
    'Request: PUT /api/v1/settings/filter-state',
    'Status: 403',
  ]);
  expect(lines[3]).toMatch(/^Time: \d{4}-\d\d-\d\dT[\d:.]+Z$/);
  expect(written[0]).not.toMatch(/private|cookie|token/i);
  await expect
    .element(page.getByRole('button', { name: 'Copied error details' }))
    .toHaveTextContent('Copied');
});

test('no answer at all copies "network error"', async () => {
  const written = clipboard();
  showRefusedNotice(null);
  await page.getByRole('button', { name: 'Copy error details' }).click();
  expect(written[0]).toContain('Status: network error');
});

test('the notice still says what happened', async () => {
  clipboard();
  showRefusedNotice(500);
  await expect
    .poll(() => page.getByRole('alert').element().textContent)
    .toContain('Your filters were not saved on the server');
});

test('Copy adds the request id the answer carried', async () => {
  const written = clipboard();
  showRefusedNotice(500, 'req-7');
  await page.getByRole('button', { name: 'Copy error details' }).click();
  expect(written[0].split('\n').at(-1)).toBe('Request ID: req-7');
});
