import { afterEach, expect, test } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import { FORGE_LABELS } from './forges';
import PullRequestDetailsDialog, {
  type ItemTarget,
} from './PullRequestDetailsDialog.svelte';

// The dialog's footer keeps the link out to the forge, and the dialog carries
// its own polite live region from the first paint, so a first message is not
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

test('"Open on GitHub" stays in the footer, pointing at the pull request', async () => {
  // The server names a forge; the link reads that name.
  FORGE_LABELS.github = 'GitHub';
  window.fetch = (async () =>
    new Response(JSON.stringify({}), {
      status: 404,
    })) as unknown as typeof fetch;
  const screen = await render(PullRequestDetailsDialog);
  screen.component.open(TARGET, 'none');
  await expect.element(page.getByRole('dialog')).toBeVisible();

  const footer = document.querySelector(
    'dialog .details-footer',
  ) as HTMLElement;
  const open = [...footer.querySelectorAll('a')].filter((a) =>
    /Open on GitHub/.test(a.textContent ?? ''),
  );
  expect(open).toHaveLength(1);
  expect(open[0].getAttribute('href')).toBe('https://example.com/42');
});
