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

test('a failed older read keeps the events already shown', async () => {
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
  render(AuditLog);
  await userEvent.click(
    page.getByRole('button', { name: 'Load older events' }),
  );
  await expect.element(page.getByText('try later')).toBeVisible();
});

test('a failed older read keeps the rows it already drew', async () => {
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
  render(AuditLog);
  await userEvent.click(
    page.getByRole('button', { name: 'Load older events' }),
  );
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

test('Custom offers a From and a To', async () => {
  serve({ events: [], cut: false });
  render(AuditLog);
  await pickCustom();
  await expect.element(page.getByLabelText('From')).toBeVisible();
});

test('a custom range asks for exactly the dates typed', async () => {
  const urls = serve({ events: [], cut: false });
  render(AuditLog);
  await pickCustom();
  await userEvent.fill(page.getByLabelText('From'), '2026-12-01T08:00');
  await userEvent.fill(page.getByLabelText('To'), '2026-12-02T09:30');
  await expect
    .poll(() =>
      new URL(urls.at(-1) ?? '', 'http://x').searchParams.get('until'),
    )
    .toBe(new Date('2026-12-02T09:30').toISOString());
});

test('a range that ends before it starts is refused and not read', async () => {
  const urls = serve({ events: [], cut: false });
  render(AuditLog);
  await pickCustom();
  await userEvent.fill(page.getByLabelText('From'), '2026-12-03T08:00');
  await expect.poll(() => urls.length).toBeGreaterThan(1);
  const reads = urls.length;
  await userEvent.fill(page.getByLabelText('To'), '2026-12-02T09:30');
  await expect.element(page.getByText(/must come before/i)).toBeVisible();
  expect(urls).toHaveLength(reads);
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
