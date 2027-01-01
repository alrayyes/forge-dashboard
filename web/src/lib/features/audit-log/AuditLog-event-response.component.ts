import { afterEach, beforeEach, expect, test } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import { dialogAxe } from '../../dialogs/dialog-axe';
import { setTimezoneSetting } from '../../time.svelte.ts';
import AuditLog from './AuditLog.svelte';

// The Response card of the audit event dialog: why a request failed, as
// labelled rows, at the three widths the app is checked at (#8220).

const realFetch = window.fetch;
const SIZES = [390, 768, 1280] as const;

const refused = {
  id: 8,
  at: new Date(Date.now() - 5 * 60_000).toISOString(),
  type: 'request',
  severity: 'warn',
  subject: 'POST /api/v1/pull-requests/rerun-checks',
  method: 'POST',
  status: 409,
  durationMs: 312,
  code: 'client_error',
  actor: 'demo-owner',
  attrs: {
    forge: 'github',
    repo: 'octo-demo/widgets',
    number: '42',
    // A long, unbroken word is what pushes a card sideways.
    response_message:
      'Checks are already running for this pull request: wait-for-the-current-run-to-finish-or-cancel-it-first-' +
      'x'.repeat(60),
    response_code: 'already_running',
  },
};

const plain = {
  ...refused,
  id: 9,
  status: 200,
  severity: 'info',
  code: undefined,
  attrs: { forge: 'github', repo: 'octo-demo/widgets', number: '42' },
};

function serve(events: object[]) {
  window.fetch = (async () =>
    new Response(JSON.stringify({ events, cut: false }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    })) as unknown as typeof fetch;
}

const dialogEl = () =>
  document.querySelector('dialog.ae-dialog') as HTMLDialogElement;
const a11y = dialogAxe(dialogEl);

beforeEach(() => {
  setTimezoneSetting('Pacific/Auckland');
});
afterEach(() => {
  window.fetch = realFetch;
  setTimezoneSetting('');
  a11y.reset();
  history.replaceState(history.state, '', location.pathname);
});

async function openEvent(width: number, events: object[]) {
  serve(events);
  await page.viewport(width, 900);
  await render(AuditLog);
  await userEvent.click(
    page.getByRole('button', { name: /^Open event/ }).first(),
  );
  await expect.element(page.getByRole('dialog')).toBeVisible();
}

for (const width of SIZES) {
  test(`${width}px: the Response card holds the message and code in labelled rows`, async () => {
    await openEvent(width, [refused]);
    const card = page.getByRole('region', { name: 'Response' });
    await expect.element(card).toBeVisible();
    await expect
      .element(card.getByText('Message', { exact: true }))
      .toBeVisible();
    await expect
      .element(card.getByText('Reason code', { exact: true }))
      .toBeVisible();
    await expect
      .element(card.getByText('already_running', { exact: true }))
      .toBeVisible();
    expect(card.element().textContent).toContain('Checks are already running');
    // After What and before Target, with no raw JSON block.
    const titles = [...document.querySelectorAll('dialog[open] h3')].map(
      (h) => h.textContent,
    );
    expect(titles).toEqual(['When', 'What', 'Response', 'Target', 'Who']);
    expect(document.querySelector('dialog[open] pre')).toBeNull();
  });

  test(`${width}px: the card wraps long text and axe finds nothing`, async () => {
    await openEvent(width, [refused]);
    await expect
      .element(page.getByRole('region', { name: 'Response' }))
      .toBeVisible();
    const dialog = dialogEl();
    expect(dialog.scrollWidth).toBeLessThanOrEqual(dialog.clientWidth);
    const card = page.getByRole('region', { name: 'Response' }).element();
    expect(card.scrollWidth).toBeLessThanOrEqual(card.clientWidth);
    for (const dd of card.querySelectorAll('dd')) {
      expect(dd.getBoundingClientRect().right).toBeLessThanOrEqual(
        dialog.getBoundingClientRect().right,
      );
    }
    expect(await a11y.clean()).toEqual([]);
    expect(await a11y.contrastClean()).toEqual([]);
  });
}

test('an event with no stored response draws no Response card', async () => {
  await openEvent(1280, [plain]);
  await expect
    .element(page.getByRole('region', { name: 'Target' }))
    .toBeVisible();
  expect(
    page.getByRole('region', { name: 'Response' }).elements(),
  ).toHaveLength(0);
});
