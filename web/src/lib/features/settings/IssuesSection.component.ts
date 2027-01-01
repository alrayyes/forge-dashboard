import { expect, test, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import IssuesSection from './IssuesSection.svelte';

const base = {
  checked: false,
  titles: [] as string[],
  counts: null,
  saved: new Set<string>(),
  pending: false,
  draft: '',
  error: '',
  note: { text: '', kind: '' as const },
  disabled: false,
  onhidechange: () => {},
  onadd: () => {},
  onremove: () => {},
  onpatternkeydown: () => {},
};

test('reports the switch state so the page can save it', async () => {
  const onhidechange = vi.fn();
  await render(IssuesSection, { ...base, onhidechange });
  await userEvent.click(
    page.getByRole('checkbox', { name: 'Hide the Dependency Dashboard issue' }),
  );
  expect(onhidechange).toHaveBeenCalledWith(true);
});

test('shows the empty state until a pattern is ignored', async () => {
  await render(IssuesSection, base);
  expect(document.getElementById('ignored-titles-empty')?.hidden).toBe(false);
});

test('lists each pattern with a remove button that names it', async () => {
  const onremove = vi.fn();
  await render(IssuesSection, {
    ...base,
    titles: ['^Weekly report'],
    onremove,
  });
  expect(document.getElementById('ignored-titles-empty')?.hidden).toBe(true);
  await userEvent.click(
    page.getByRole('button', { name: 'Remove ^Weekly report' }),
  );
  expect(onremove).toHaveBeenCalledWith('^Weekly report');
});

test('reports an add and flags the field when the page passes an error', async () => {
  const onadd = vi.fn();
  await render(IssuesSection, { ...base, error: 'Not a valid pattern', onadd });
  const input = page.getByRole('textbox', { name: 'Pattern' });
  await expect.element(input).toHaveAttribute('aria-invalid', 'true');
  await expect
    .element(input)
    .toHaveAttribute(
      'aria-describedby',
      'ignored-titles-hint ignored-titles-error',
    );
  await expect.element(page.getByText('Not a valid pattern')).toBeVisible();
  await userEvent.click(page.getByRole('button', { name: 'Add' }));
  expect(onadd).toHaveBeenCalledTimes(1);
});

test('disables the controls while settings load and shows the note', async () => {
  await render(IssuesSection, {
    ...base,
    disabled: true,
    note: { text: 'Saved', kind: 'ok' },
  });
  await expect
    .element(page.getByRole('checkbox', { name: /Dependency Dashboard/ }))
    .toBeDisabled();
  await expect
    .element(page.getByRole('button', { name: 'Add' }))
    .toBeDisabled();
  await expect.element(page.getByRole('status')).toHaveTextContent('Saved');
});

test('says nothing about ignored titles before the settings are read', async () => {
  await render(IssuesSection, { ...base, disabled: true });
  expect(document.getElementById('ignored-titles-empty')?.hidden).toBe(true);
});
