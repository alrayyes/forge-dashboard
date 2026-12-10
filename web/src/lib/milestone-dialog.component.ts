import { afterEach, expect, test } from 'vitest';
import { page } from 'vitest/browser';
import { FORGE } from '../../../tests/milestone-issues-body-helper';
import { openMilestone } from './milestone-dialog.js';

// The dialog is mounted by the first call, not by the page, so the very first
// open has to find it ready.

const realFetch = window.fetch;
afterEach(() => {
  window.fetch = realFetch;
  document.getElementById('milestone-dialog')?.remove();
});

test('the first call mounts the dialog and opens it', async () => {
  window.fetch = (() => new Promise(() => {})) as unknown as typeof fetch;
  openMilestone({
    title: 'v2.0',
    targets: [{ forge: FORGE, repo: 'o/api', number: 1 }],
    opener: document.body,
    onOpenIssue: () => {},
    onOpenLinked: () => {},
  });

  await expect
    .element(page.getByRole('dialog', { name: 'v2.0' }))
    .toBeVisible();
});
