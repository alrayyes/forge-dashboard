import { createRawSnippet } from 'svelte';
import { expect, test } from 'vitest';
import { userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import HelpSearch from './HelpSearch.svelte';
import { searchRecords } from './search.js';

const records = searchRecords([
  {
    slug: 'bring-a-branch-up-to-date',
    title: 'Bring a branch up to date',
    description: 'Update a branch that is behind.',
    sections: [
      { id: null, heading: null, text: 'A behind branch can be updated.' },
      {
        id: 'ask-a-bot',
        heading: 'Ask a bot',
        text: 'Dependabot and Renovate pull requests have a rebase button of their own.',
      },
    ],
  },
]);

const children = createRawSnippet(() => ({
  render: () => '<p data-testid="index">The index</p>',
}));

const draw = (recordsProp: typeof records | null = records) =>
  render(HelpSearch, { records: recordsProp, children });

test('shows the index and says nothing while the box is empty', async () => {
  const screen = await draw();

  await expect.element(screen.getByTestId('index')).toBeVisible();
  expect(screen.container.querySelector('[role="status"]')?.textContent).toBe(
    '',
  );
});

test('swaps the index for results that open the heading', async () => {
  const screen = await draw();

  await screen.getByRole('textbox', { name: 'Search help' }).fill('rebase');

  await expect.element(screen.getByText('1 page matches')).toBeVisible();
  expect(screen.container.querySelector('[data-testid="index"]')).toBeNull();
  const section = screen.getByRole('link', { name: 'Ask a bot' });
  await expect
    .element(section)
    .toHaveAttribute('href', '/help/bring-a-branch-up-to-date#ask-a-bot');
  expect(screen.container.querySelector('mark')?.textContent).toBe('rebase');
  await expect
    .element(screen.getByRole('link', { name: 'Bring a branch up to date' }))
    .toHaveAttribute('href', '/help/bring-a-branch-up-to-date');
});

test('says nothing matched and browses all pages', async () => {
  const screen = await draw();
  const box = screen.getByRole('textbox', { name: 'Search help' });

  await box.fill('zebra');
  await expect
    .element(screen.getByText('Nothing matched “zebra”.'))
    .toBeVisible();
  await screen.getByRole('link', { name: 'Browse all pages' }).click();

  await expect.element(screen.getByTestId('index')).toBeVisible();
  await expect.element(box).toHaveValue('');
  await expect.element(box).toHaveFocus();
});

test('keeps the index up until the records have loaded', async () => {
  const screen = await draw(null);

  await screen.getByRole('textbox', { name: 'Search help' }).fill('rebase');

  await expect.element(screen.getByTestId('index')).toBeVisible();
  expect(screen.container.querySelector('[role="status"]')?.textContent).toBe(
    '',
  );
});

test('clears on Escape and with the clear button', async () => {
  const screen = await draw();
  const box = screen.getByRole('textbox', { name: 'Search help' });

  await box.fill('rebase');
  await box.click();
  await userEvent.keyboard('{Escape}');
  await expect.element(box).toHaveValue('');
  await expect.element(screen.getByTestId('index')).toBeVisible();

  await box.fill('rebase');
  await screen.getByRole('button', { name: 'Clear search' }).click();
  await expect.element(box).toHaveValue('');
});

test('takes focus on "/" outside a field', async () => {
  const screen = await draw();

  document.body.dispatchEvent(
    new KeyboardEvent('keydown', { key: '/', bubbles: true }),
  );

  await expect
    .element(screen.getByRole('textbox', { name: 'Search help' }))
    .toHaveFocus();
});

test('marks as the other searches do, flashing once after the typing stops', async () => {
  const screen = await draw();
  const box = screen.getByRole('textbox', { name: 'Search help' });

  await box.fill('rebase');

  const mark = () => screen.container.querySelector('mark') as HTMLElement;
  await expect.poll(() => mark()?.hasAttribute('data-flash')).toBe(true);
  expect(mark().className).toContain('search-mark');
  expect(getComputedStyle(mark()).fontWeight).toBe(
    getComputedStyle(mark().parentElement as HTMLElement).fontWeight,
  );
  await expect.element(box).toHaveFocus();
});
