import { afterEach, expect, test } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import { FORGE_LABELS } from '../data/forges';
import PullRequestDetailsDialog, {
  type ItemTarget,
} from './PullRequestDetailsDialog.svelte';

// The footer has no "Open on <forge>" button: the one in the header is the
// link out to the forge (#8250). The dialog carries its own polite live region from the first paint, so a first message is not
// lost to a region that is only just inserted (#5931, criterion 3).

const TARGET: ItemTarget = {
  forge: 'github',
  repo: 'alrayyes/forge-dashboard',
  title: 'Add structured logging',
  url: 'https://example.com/42',
  subject: 'pull-request',
  number: 42,
  kind: 'regular',
};

const realFetch = window.fetch;

afterEach(() => {
  delete FORGE_LABELS.github;
  window.fetch = realFetch;
  document.querySelector('dialog')?.close();
});

test('the dialog has its own live region from the first paint', async () => {
  // Nothing is opened and nothing is read: the region is there already.
  await render(PullRequestDetailsDialog);

  expect(
    document.querySelectorAll(
      'dialog.details-dialog > [role="status"][aria-live="polite"]',
    ),
  ).toHaveLength(1);
});

test('a footer with no actions takes no room', async () => {
  window.fetch = (async () =>
    new Response(JSON.stringify({}), {
      status: 404,
    })) as unknown as typeof fetch;
  const screen = await render(PullRequestDetailsDialog);
  screen.component.open(TARGET, 'none');
  await expect.element(page.getByRole('dialog')).toBeVisible();

  const footer = document.querySelector('.details-footer') as HTMLElement;
  expect(footer.getBoundingClientRect().height).toBe(0);
});

test('the footer has no "Open on GitHub" button; the header button is the one link', async () => {
  // The server names a forge; the pill reads that name.
  FORGE_LABELS.github = 'GitHub';
  window.fetch = (async () =>
    new Response(JSON.stringify({}), {
      status: 404,
    })) as unknown as typeof fetch;
  const screen = await render(PullRequestDetailsDialog);
  screen.component.open(TARGET, 'none');
  await expect.element(page.getByRole('dialog')).toBeVisible();

  const dialog = document.querySelector('dialog') as HTMLElement;
  expect(dialog.querySelector('.details-footer a')).toBeNull();
  const open = [...dialog.querySelectorAll('a')].filter((a) =>
    /Open on/.test(a.textContent ?? ''),
  );
  expect(open).toHaveLength(1);
  const ref = page.getByRole('link', {
    name: 'Open on GitHub (opens in a new tab)',
  });
  await expect.element(ref).toBeVisible();
  await expect.element(ref).toHaveAttribute('href', 'https://example.com/42');
  expect(dialog.querySelector('.details-reference a')).toBeNull();
});
