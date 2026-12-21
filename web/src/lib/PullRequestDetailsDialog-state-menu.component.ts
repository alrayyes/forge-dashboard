import { afterEach, expect, test } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import type { StateMenu } from './issue-dialog-actions';
import PullRequestDetailsDialog, {
  type ItemTarget,
} from './PullRequestDetailsDialog.svelte';

// The Open pill sits a pill gap above the CI and Behind pills in the Status
// section instead of on top of them (#8156).

const none = { count: 0, logins: [] };
const realFetch = window.fetch;

function serve() {
  window.fetch = (async () =>
    new Response(
      JSON.stringify({
        description: {
          text: 'A description.',
          truncated: false,
          edited: false,
          reactions: { thumbsUp: none, thumbsDown: none },
        },
        comments: [],
        commentCount: 0,
        commentsTruncated: false,
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    )) as unknown as typeof fetch;
}

// The row's own chips: a CI pill and a Behind pill, in one flex line that wraps.
function chips() {
  const node = document.createElement('span');
  node.className = 'details-state';
  for (const text of ['Failing CI', 'Behind main']) {
    const pill = document.createElement('span');
    pill.textContent = text;
    pill.style.cssText = 'display:inline-block;width:120px';
    node.append(pill);
  }
  return node;
}

const menus: Record<'pull-request' | 'issue', StateMenu> = {
  'pull-request': {
    label: 'Open',
    alongside: true,
    items: [
      { id: 'pr-close', label: 'Close pull request', run: () => {} },
      { id: 'pr-comment', label: 'Close with a comment', run: () => {} },
    ],
  },
  issue: {
    label: 'Open',
    items: [
      { id: 'issue-close', label: 'Close issue', run: () => {} },
      { id: 'issue-comment', label: 'Close with a comment', run: () => {} },
    ],
  },
};

async function openAt(width: number, subject: 'pull-request' | 'issue') {
  serve();
  await page.viewport(width, 900);
  const screen = await render(PullRequestDetailsDialog);
  const target: ItemTarget = {
    forge: 'alpha',
    repo: 'acme/widgets',
    title: 'A title',
    url: 'https://example.com/acme/widgets/pull/9',
    subject,
    number: 9,
    kind: 'regular',
    status: { state: chips(), attributes: document.createElement('div') },
  };
  screen.component.open(target, 'none');
  screen.component.setChrome({
    status: null,
    feedback: null,
    option: null,
    stateMenu: menus[subject],
    actions: [],
  });
  await expect.element(page.getByRole('dialog')).toBeVisible();
  await expect
    .poll(() => document.querySelector('.details-skeleton'))
    .toBeNull();
}

afterEach(() => {
  window.fetch = realFetch;
  document.querySelector('dialog')?.close();
});

const dialogEl = () => document.querySelector('dialog') as HTMLDialogElement;

test('the Open pill sits a pill gap above the CI and Behind pills', async () => {
  await openAt(1280, 'pull-request');
  const section = dialogEl().querySelector(
    '.details-status-section',
  ) as HTMLElement;
  const [menu, row] = [
    ...section.querySelectorAll<HTMLElement>('.details-status'),
  ];
  const gap = getComputedStyle(section).getPropertyValue('--pill-gap').trim();
  expect(gap, 'the token is defined').not.toBe('');
  const px =
    parseFloat(getComputedStyle(menu).getPropertyValue('--pill-gap')) ||
    Number.parseFloat(gap);
  const between =
    row.getBoundingClientRect().top - menu.getBoundingClientRect().bottom;
  expect(between).toBeCloseTo(px, 0);
  expect(px).toBeGreaterThan(0);
  // The Behind pill's own gap to the CI pill is the same token.
  const state = row.querySelector('.details-state') as HTMLElement;
  expect(parseFloat(getComputedStyle(state).rowGap)).toBeCloseTo(px, 0);
});
