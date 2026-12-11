import { afterEach, expect, test } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import DisplaySection from './DisplaySection.svelte';
import { setTimezoneSetting } from './time.svelte.js';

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
  await page
    .getByRole('combobox', { name: 'Time zone' })
    .selectOptions('Europe/Amsterdam');
  await expect
    .element(page.getByText('Could not save time zone.'))
    .toBeVisible();
  await expect
    .element(page.getByRole('combobox', { name: 'Time zone' }))
    .toHaveValue('');
});
