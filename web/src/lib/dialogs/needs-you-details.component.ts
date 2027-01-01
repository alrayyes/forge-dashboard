import { afterEach, expect, test } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import { forgeNotices } from '#lib/forge-notices.svelte.js';
import PullRequestDetailsDialog from './PullRequestDetailsDialog.svelte';

// The details pop-up shows the chip its row shows (#8876).

const realFetch = window.fetch;

afterEach(() => {
  forgeNotices.reset();
  window.fetch = realFetch;
  document.querySelector('dialog')?.close();
});

const notice = {
  forge: 'forgejo',
  fullName: 'demo-owner/demo-repo',
  number: 7,
  kinds: ['assigned'],
};

async function open(subject: 'pull-request' | 'issue', state: string) {
  window.fetch = (async (url: string) => {
    if (String(url).includes('forge-notifications'))
      return Response.json({ forgejo: 'on', notifications: [notice] });
    const none = { count: 0, logins: [] };
    return Response.json({
      description: {
        text: 'A description.',
        truncated: false,
        edited: false,
        reactions: { thumbsUp: none, thumbsDown: none },
      },
      comments: [],
      commentCount: 0,
      commentsTruncated: false,
      ...(subject === 'issue' ? { state } : { pullRequest: { state } }),
    });
  }) as typeof fetch;
  await forgeNotices.read();
  const screen = await render(PullRequestDetailsDialog);
  screen.component.open(
    {
      forge: 'forgejo',
      repo: 'demo-owner/demo-repo',
      number: 7,
      subject,
      title: 'Add structured logging',
      url: 'https://example.com/7',
    },
    'none',
  );
  await expect.element(page.getByRole('dialog')).toBeVisible();
}

const chip = () => document.querySelector('.details-header .needs-amber');
const words = () => chip()?.textContent?.replace(/\s+/g, ' ').trim();

test.each(['pull-request', 'issue'] as const)(
  'an open %s says why',
  async (subject) => {
    await open(subject, 'open');

    await expect.poll(words).toBe('Assigned to you (needs you)');
  },
);

test.each([
  ['pull-request', 'merged'],
  ['pull-request', 'closed'],
  ['issue', 'closed'],
] as const)('a %s that is %s has none', async (subject, state) => {
  await open(subject, state);

  await expect
    .poll(() => document.querySelector('.details-header')?.textContent)
    .toMatch(new RegExp(state, 'i'));
  expect(chip()).toBeNull();
});
