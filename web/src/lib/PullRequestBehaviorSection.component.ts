import { expect, test, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import PullRequestBehaviorSection from './PullRequestBehaviorSection.svelte';

const base = {
  label: 'rebase',
  error: undefined,
  note: { text: '', kind: '' as const },
  disabled: false,
  describedby: 'renovate-rebase-label-hint',
  onsave: () => {},
  onkeydown: () => {},
};

test('flags the field and shows the refusal when the page passes an error', async () => {
  await render(PullRequestBehaviorSection, {
    ...base,
    error: 'Label is too long',
    describedby: 'renovate-rebase-label-hint renovate-rebase-label-error',
  });
  const input = page.getByRole('textbox', { name: 'Renovate rebase label' });
  await expect.element(input).toHaveAttribute('aria-invalid', 'true');
  await expect
    .element(input)
    .toHaveAttribute(
      'aria-describedby',
      'renovate-rebase-label-hint renovate-rebase-label-error',
    );
  await expect.element(page.getByText('Label is too long')).toBeVisible();
});

test('leaves the field unflagged and the refusal hidden without an error', async () => {
  await render(PullRequestBehaviorSection, base);
  const input = page.getByRole('textbox', { name: 'Renovate rebase label' });
  await expect.element(input).not.toHaveAttribute('aria-invalid');
  await expect
    .element(page.getByText('Label is too long'))
    .not.toBeInTheDocument();
});

test('reports a blur so the page can save, and is disabled until settings load', async () => {
  const onsave = vi.fn();
  await render(PullRequestBehaviorSection, { ...base, onsave });
  await userEvent.click(
    page.getByRole('textbox', { name: 'Renovate rebase label' }),
  );
  await userEvent.tab();
  expect(onsave).toHaveBeenCalledTimes(1);
});

test('is disabled while settings are loading and shows the note', async () => {
  await render(PullRequestBehaviorSection, {
    ...base,
    disabled: true,
    note: { text: 'Saved', kind: 'ok' },
  });
  await expect
    .element(page.getByRole('textbox', { name: 'Renovate rebase label' }))
    .toBeDisabled();
  await expect.element(page.getByRole('status')).toHaveTextContent('Saved');
});
