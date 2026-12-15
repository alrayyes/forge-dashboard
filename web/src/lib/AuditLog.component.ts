import { afterEach, beforeEach, expect, test } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import AuditLog from './AuditLog.svelte';
import { subjectsInGroup } from './audit-event-label';
import { setTimezoneSetting } from './time.svelte';

// The audit log page reading /api/v1/server-events and drawing it (#7072).

const realFetch = window.fetch;
// The zone saved in Settings, which every page follows (#7473). The browser's
// own zone is whatever the runner has, so no test depends on it.
beforeEach(() => setTimezoneSetting('Pacific/Auckland'));
afterEach(() => {
  window.fetch = realFetch;
  setTimezoneSetting('');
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

const subjectsOf = (url: string | undefined) =>
  new URL(url ?? '', 'http://x').searchParams.getAll('subject');

const twoEvents = () =>
  serve({
    events: [event(1), event(2, { severity: 'warn', subject: 'close' })],
    cut: false,
  });

const rowTexts = () =>
  [...document.querySelectorAll('tbody tr:not(.day)')].map(
    (r) => r.textContent ?? '',
  );

test('lists the newest event first', async () => {
  twoEvents();
  render(AuditLog);
  await expect.element(page.getByText('Failed')).toBeVisible();
  expect(rowTexts()[0]).toContain('Closed');
});

test('says Done for an action that went through', async () => {
  twoEvents();
  render(AuditLog);
  await expect.element(page.getByText('Done')).toBeVisible();
});

test('asks for forge calls by default', async () => {
  const urls = serve({ events: [], cut: false });
  render(AuditLog);
  await expect.element(page.getByText('No events match.')).toBeVisible();
  expect(urls[0]).toContain('type=forge_call');
});

test('two selected groups ask for exactly their subjects', async () => {
  const urls = serve({ events: [], cut: false });
  render(AuditLog);
  await userEvent.click(page.getByRole('checkbox', { name: 'Merging' }));
  await userEvent.click(
    page.getByRole('checkbox', { name: 'Close and reopen' }),
  );
  await expect
    .poll(() => subjectsOf(urls.at(-1)).toSorted((a, b) => a.localeCompare(b)))
    .toEqual(
      [
        ...subjectsInGroup('Merging'),
        ...subjectsInGroup('Close and reopen'),
      ].toSorted((a, b) => a.localeCompare(b)),
    );
});

test('Any clears the selected groups', async () => {
  const urls = serve({ events: [], cut: false });
  render(AuditLog);
  await userEvent.click(page.getByRole('checkbox', { name: 'Merging' }));
  await userEvent.click(page.getByRole('checkbox', { name: 'Any' }));
  await expect.poll(() => subjectsOf(urls.at(-1))).toEqual([]);
});

test('the Action filter is hidden for API requests', async () => {
  serve({ events: [], cut: false });
  render(AuditLog);
  await userEvent.selectOptions(
    page.getByRole('combobox', { name: /^Show/ }),
    'requests',
  );
  await expect
    .element(page.getByText('Action', { exact: true }))
    .not.toBeInTheDocument();
});

test('Errors only is not offered for forge actions', async () => {
  serve({ events: [], cut: false });
  render(AuditLog);
  await expect
    .element(page.getByRole('option', { name: 'Errors only' }))
    .not.toBeInTheDocument();
});

test('Errors only is offered for API requests', async () => {
  serve({ events: [], cut: false });
  render(AuditLog);
  await userEvent.selectOptions(
    page.getByRole('combobox', { name: /^Show/ }),
    'requests',
  );
  await expect
    .element(page.getByRole('option', { name: 'Errors only' }))
    .toBeInTheDocument();
});

test('going back to forge actions drops Errors only', async () => {
  serve({ events: [], cut: false });
  render(AuditLog);
  await userEvent.selectOptions(
    page.getByRole('combobox', { name: /^Show/ }),
    'requests',
  );
  await userEvent.selectOptions(
    page.getByRole('combobox', { name: /^Outcome/ }),
    'errors',
  );
  await userEvent.selectOptions(
    page.getByRole('combobox', { name: /^Show/ }),
    'actions',
  );
  await expect
    .element(page.getByRole('combobox', { name: /^Outcome/ }))
    .toHaveValue('warnings');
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

// A first page with older events behind it, then a failing read.
function serveThenFail() {
  let n = 0;
  window.fetch = (() => {
    n += 1;
    return Promise.resolve(
      n === 1
        ? new Response(
            JSON.stringify({
              events: [event(5)],
              cut: false,
              nextBefore: 'tok1',
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          )
        : new Response(JSON.stringify({ error: 'try later' }), {
            status: 500,
            headers: { 'Content-Type': 'application/json' },
          }),
    );
  }) as unknown as typeof fetch;
}

const loadOlder = () =>
  userEvent.click(page.getByRole('button', { name: 'Load older events' }));

test('a failed older read says why', async () => {
  serveThenFail();
  render(AuditLog);
  await loadOlder();
  await expect.element(page.getByText('try later')).toBeVisible();
});

test('a failed older read keeps the rows it already drew', async () => {
  serveThenFail();
  render(AuditLog);
  await loadOlder();
  await expect.element(page.getByText('try later')).toBeVisible();
  expect(rowTexts()).toHaveLength(1);
});

test('Any is not clickable while no group is picked', async () => {
  serve({ events: [], cut: false });
  render(AuditLog);
  await expect
    .element(page.getByRole('checkbox', { name: 'Any' }))
    .toBeDisabled();
});

const pickCustom = () =>
  userEvent.selectOptions(
    page.getByRole('combobox', { name: /^When/ }),
    'custom',
  );

const paramOf = (url: string | undefined, name: string) =>
  new URL(url ?? '', 'http://x').searchParams.get(name);

test('Custom offers a From', async () => {
  serve({ events: [], cut: false });
  render(AuditLog);
  await pickCustom();
  await expect.element(page.getByLabelText('From')).toBeVisible();
});

test('Custom offers a To', async () => {
  serve({ events: [], cut: false });
  render(AuditLog);
  await pickCustom();
  await expect.element(page.getByLabelText('To')).toBeVisible();
});

test('a custom From is read in the saved timezone, as UTC', async () => {
  const urls = serve({ events: [], cut: false });
  render(AuditLog);
  await pickCustom();
  await userEvent.fill(page.getByLabelText('From'), '2026-12-01T08:00');
  await expect
    .poll(() => paramOf(urls.at(-1), 'since'))
    .toBe('2026-11-30T19:00:00.000Z');
});

test('a custom To is read in the saved timezone, as UTC', async () => {
  const urls = serve({ events: [], cut: false });
  render(AuditLog);
  await pickCustom();
  await userEvent.fill(page.getByLabelText('To'), '2026-12-02T09:30');
  await expect
    .poll(() => paramOf(urls.at(-1), 'until'))
    .toBe('2026-12-01T20:30:00.000Z');
});

test('a To alone leaves the start open', async () => {
  const urls = serve({ events: [], cut: false });
  render(AuditLog);
  await pickCustom();
  await userEvent.fill(page.getByLabelText('To'), '2026-12-02T09:30');
  await expect.poll(() => paramOf(urls.at(-1), 'until')).not.toBeNull();
  expect(paramOf(urls.at(-1), 'since')).toBeNull();
});

test('a From alone leaves the end open', async () => {
  const urls = serve({ events: [], cut: false });
  render(AuditLog);
  await pickCustom();
  await userEvent.fill(page.getByLabelText('From'), '2026-12-01T08:00');
  await expect.poll(() => paramOf(urls.at(-1), 'since')).not.toBeNull();
  expect(paramOf(urls.at(-1), 'until')).toBeNull();
});

// A From typed, then a To before it.
async function reverseRange() {
  const urls = serve({ events: [event(1)], cut: false });
  render(AuditLog);
  await pickCustom();
  await userEvent.fill(page.getByLabelText('From'), '2026-12-03T08:00');
  const reads = urls.length;
  await userEvent.fill(page.getByLabelText('To'), '2026-12-02T09:30');
  return { urls, reads };
}

test('a range that ends before it starts says so', async () => {
  await reverseRange();
  await expect.element(page.getByText(/must come before/i)).toBeVisible();
});

test('a range that ends before it starts is not read', async () => {
  const { urls, reads } = await reverseRange();
  expect(urls).toHaveLength(reads);
});

test('a refused range empties the table', async () => {
  await reverseRange();
  await expect.element(page.getByText('No events match.')).toBeVisible();
});

test('changing another filter while the range is refused reads nothing', async () => {
  const { urls, reads } = await reverseRange();
  await userEvent.selectOptions(
    page.getByRole('combobox', { name: /^Outcome/ }),
    'warnings',
  );
  expect(urls).toHaveLength(reads);
});

test('a refused range marks From and To as invalid', async () => {
  await reverseRange();
  await expect
    .element(page.getByLabelText('To'))
    .toHaveAttribute('aria-invalid', 'true');
});

test('says only the newest are shown while cut is true', async () => {
  serve({ events: [event(1)], cut: true });
  render(AuditLog);
  await expect.element(page.getByText(/only the newest/i)).toBeVisible();
});

test('asks to sign in when the server says 401', async () => {
  window.fetch = (() =>
    Promise.resolve(
      new Response('{}', { status: 401 }),
    )) as unknown as typeof fetch;
  render(AuditLog);
  await expect.element(page.getByText(/sign in/i)).toBeVisible();
});

test('shows the server error when the first read fails', async () => {
  window.fetch = (() =>
    Promise.resolve(
      new Response(JSON.stringify({ error: 'store down' }), {
        status: 500,
        headers: { 'Content-Type': 'application/json' },
      }),
    )) as unknown as typeof fetch;
  render(AuditLog);
  await expect.element(page.getByText('store down')).toBeVisible();
});

test('does not nest a second main inside the layout main', async () => {
  serve({ events: [], cut: false });
  render(AuditLog);
  await expect.element(page.getByText('No events match.')).toBeVisible();
  expect(document.querySelectorAll('main')).toHaveLength(0);
});

// A row at 23:30 UTC is 12:30 the next day in Auckland (UTC+13 in December).
const lateEvent = () =>
  serve({
    events: [event(1, { at: '2026-12-01T23:30:15.000Z' })],
    cut: false,
  });

test('a row shows its time in the saved timezone', async () => {
  lateEvent();
  render(AuditLog);
  await expect.element(page.getByText('Done')).toBeVisible();
  expect(rowTexts()[0]).toContain('12:30:15');
});

// 12:00 UTC is 01:00 the next day in Auckland, still the same day in Amsterdam.
test('a row sits under the day it falls on in the saved timezone', async () => {
  serve({ events: [event(1, { at: '2026-12-01T12:00:00.000Z' })], cut: false });
  render(AuditLog);
  await expect.element(page.getByText('Done')).toBeVisible();
  expect(document.querySelector('tr.day')?.textContent).toContain('2026-12-02');
});

test('the note names no timezone the person did not pick', async () => {
  lateEvent();
  render(AuditLog);
  await expect.element(page.getByText('Done')).toBeVisible();
  expect(document.querySelector('caption')?.textContent).toBe(
    'Times in your timezone, newest first.',
  );
});
