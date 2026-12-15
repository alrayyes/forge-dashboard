import { afterEach, expect, test } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import { registerForgeCapabilities, resetForgeCapabilities } from './forges';
import PullRequestDetailsDialog, {
  type ItemTarget,
} from './PullRequestDetailsDialog.svelte';

// The forge's logo beside the footer's "Open on …" link (#5198).

const TARGET: ItemTarget = {
  forge: 'alpha',
  repo: 'acme/widgets',
  title: 'chore(deps): bump a thing',
  url: 'https://example.com/acme/widgets/pull/199',
  subject: 'pull-request',
  number: 199,
  kind: 'regular',
};

const none = { count: 0, logins: [] };
const BODY = {
  description: {
    text: 'A description.',
    truncated: false,
    edited: false,
    reactions: { thumbsUp: none, thumbsDown: none },
  },
  comments: [],
  commentCount: 0,
  commentsTruncated: false,
};

const realFetch = window.fetch;

async function openDialog() {
  window.fetch = (async () =>
    new Response(JSON.stringify(BODY), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    })) as unknown as typeof fetch;
  const screen = await render(PullRequestDetailsDialog);
  screen.component.open(TARGET, 'none');
  await expect.element(page.getByRole('dialog')).toBeVisible();
}

const link = () =>
  document.querySelector('.details-open-link') as HTMLAnchorElement;

afterEach(() => {
  window.fetch = realFetch;
  resetForgeCapabilities();
  document.querySelector('dialog')?.close();
});

test('the Open on link carries the forge mark', async () => {
  registerForgeCapabilities([
    { forge: 'alpha', capabilities: { brandMark: 'github' } },
  ]);
  await openDialog();
  expect(
    link().querySelector('svg.forge-mark')?.getAttribute('data-mark'),
  ).toBe('github');
});

test('the Open on link keeps its name with the mark', async () => {
  registerForgeCapabilities([
    { forge: 'alpha', capabilities: { brandMark: 'github' } },
  ]);
  await openDialog();
  expect(link().textContent?.replace(/\s+/g, ' ').trim()).toBe(
    'Open on alpha(opens in a new tab)',
  );
});

test('a forge with no mark leaves the link as it was', async () => {
  await openDialog();
  expect(link().querySelector('svg.forge-mark')).toBeNull();
});
