import { afterEach, expect, test } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import AuditLog from './AuditLog.svelte';
import { subjectsInGroup } from './audit-event-label';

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

// The instant a local wall time is, built from its parts and the zone's
// offset, so it doesn't share the page's own string parsing.
const utc = (y: number, mo: number, d: number, h: number, mi: number) =>
  new Date(
    Date.UTC(y, mo - 1, d, h, mi) +
      new Date(y, mo - 1, d, h, mi).getTimezoneOffset() * 60_000,
  ).toISOString();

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

test('a custom From is read as the local time typed, in UTC', async () => {
  const urls = serve({ events: [], cut: false });
  render(AuditLog);
  await pickCustom();
  await userEvent.fill(page.getByLabelText('From'), '2026-12-01T08:00');
  await expect
    .poll(() => paramOf(urls.at(-1), 'since'))
    .toBe(utc(2026, 12, 1, 8, 0));
});

test('a custom To is read as the local time typed, in UTC', async () => {
  const urls = serve({ events: [], cut: false });
  render(AuditLog);
  await pickCustom();
  await userEvent.fill(page.getByLabelText('To'), '2026-12-02T09:30');
  await expect
    .poll(() => paramOf(urls.at(-1), 'until'))
    .toBe(utc(2026, 12, 2, 9, 30));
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
