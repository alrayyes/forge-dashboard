import { afterEach, expect, test } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import { setTimezoneSetting } from '../../time.svelte.js';
import DisplaySection from './DisplaySection.svelte';

// The Display section saves a theme or a time zone the moment it is picked,
// and puts the old choice back when the server refuses (#352, #996).
const realFetch = window.fetch;

afterEach(() => {
  window.fetch = realFetch;
  setTimezoneSetting('');
});

test('a refused theme save puts the old theme back and says so', async () => {
  window.fetch = (() =>
    Promise.resolve(
      new Response('{}', { status: 400 }),
    )) as unknown as typeof fetch;
  await render(DisplaySection, { theme: '' });
  await page.getByRole('radio', { name: 'Dark' }).click({ force: true });
  await expect.element(page.getByText('Could not save theme.')).toBeVisible();
  await expect
    .element(page.getByRole('radio', { name: 'System' }))
    .toBeChecked();
});

test('a refused time zone save puts the old zone back and says so', async () => {
  window.fetch = (() =>
    Promise.resolve(
      new Response('{}', { status: 400 }),
    )) as unknown as typeof fetch;
  await render(DisplaySection, { theme: '' });
  const previewBefore =
    document.getElementById('timezone-preview')?.textContent;
  expect(previewBefore).toBeTruthy();
  await page
    .getByRole('combobox', { name: 'Time zone' })
    .selectOptions('Europe/Amsterdam');
  await expect
    .element(page.getByText('Could not save time zone.'))
    .toBeVisible();
  // The preview keeps the browser's zone name, as the old zone is put back.
  expect(document.getElementById('timezone-preview')?.textContent).toBe(
    previewBefore,
  );
  await expect
    .element(page.getByRole('combobox', { name: 'Time zone' }))
    .toHaveValue('');
});

// Moved from tests/timezone.spec.ts (#5931).
const zoneSelect = () => page.getByRole('combobox', { name: 'Time zone' });
const preview = () =>
  document.getElementById('timezone-preview') as HTMLElement;

function answerWith(status: number, calls: { body: string; method: string }[]) {
  window.fetch = ((_url: string, init?: RequestInit) => {
    calls.push({
      body: String(init?.body ?? ''),
      method: init?.method ?? 'GET',
    });
    return Promise.resolve(new Response('{}', { status }));
  }) as unknown as typeof fetch;
}

test('the time zone defaults to the browser zone, named in the option', async () => {
  await render(DisplaySection, { theme: '' });
  await expect.element(zoneSelect()).toHaveValue('');
  const browserOption = document.querySelector(
    '#timezone-select option[value=""]',
  );
  expect(browserOption?.textContent).toBe(
    `Browser default (${new Intl.DateTimeFormat().resolvedOptions().timeZone})`,
  );
  expect(
    document.querySelectorAll('#timezone-select option[value="UTC"]'),
  ).toHaveLength(1);
});

test('a picked time zone saves at once, previews its name and says Saved', async () => {
  const calls: { body: string; method: string }[] = [];
  answerWith(200, calls);
  await render(DisplaySection, { theme: '' });
  await zoneSelect().selectOptions('UTC');
  await expect.element(page.getByText('Saved.')).toBeVisible();
  expect(calls).toEqual([
    { method: 'PUT', body: JSON.stringify({ timezone: 'UTC' }) },
  ]);
  expect(preview().textContent).toMatch(/\d{2}:\d{2}.* UTC/);
  expect(document.getElementById('timezone-status')?.textContent).toBe(
    'Saved.',
  );
});

test('choosing the browser default saves an empty name', async () => {
  const calls: { body: string; method: string }[] = [];
  answerWith(200, calls);
  setTimezoneSetting('Asia/Tokyo');
  await render(DisplaySection, { theme: '' });
  await expect.element(zoneSelect()).toHaveValue('Asia/Tokyo');
  expect(preview().textContent).toContain('Asia/Tokyo');
  await zoneSelect().selectOptions('');
  await expect
    .poll(() => calls.map((c) => c.body))
    .toEqual([JSON.stringify({ timezone: '' })]);
  expect(preview().textContent).not.toContain('Asia/Tokyo');
});
