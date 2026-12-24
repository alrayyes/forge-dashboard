import { expect, test } from 'vitest';
import { userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import RepoCombobox from './RepoCombobox.svelte';

// The repository picker marks what typing matched in each listed name (#8470).
// Its keyboard use and option names stay as they were.

const draw = () =>
  render(RepoCombobox, {
    id: 'target',
    labelledby: 'target-label',
    options: ['demo/owl-owl', 'demo/cat', 'demo/Owlet'],
    value: '',
    onchange: () => {},
  });

const marked = () =>
  [...document.querySelectorAll('[role="option"] mark')].map(
    (m) => m.textContent,
  );

test('marks every occurrence in each listed name as typed', async () => {
  const screen = await draw();
  const box = screen.getByRole('combobox');

  await box.fill('owl');

  expect(marked()).toEqual(['owl', 'owl', 'Owl']);
  await expect
    .element(screen.getByRole('option', { name: 'demo/owl-owl', exact: true }))
    .toBeVisible();
  await userEvent.keyboard('{ArrowDown}');
  await expect
    .element(screen.getByRole('option', { name: 'demo/owl-owl', exact: true }))
    .toHaveAttribute('aria-selected', 'true');
  await expect.element(box).toHaveFocus();
  await expect
    .poll(() => document.querySelector('[role="option"] mark[data-flash]'))
    .not.toBeNull();
});

test('marks nothing until something is typed', async () => {
  const screen = await draw();

  await screen.getByRole('combobox').click();

  await expect.element(screen.getByRole('listbox')).toBeVisible();
  expect(marked()).toEqual([]);
});
