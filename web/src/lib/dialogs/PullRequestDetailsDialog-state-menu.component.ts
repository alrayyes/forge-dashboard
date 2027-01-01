import { afterEach, expect, test } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import type { StateMenu } from '../issue-dialog-actions';
import { AXE_TAGS, dialogAxe } from './dialog-axe';
import PullRequestDetailsDialog, {
  type ItemTarget,
} from './PullRequestDetailsDialog.svelte';

// The state pill's menu in both dialogs (#8156): it names itself as a state
// control, so the close actions under an "Open" pill read as ways to change
// the state, and the pill sits a pill gap above the CI and Behind pills in the
// Status section instead of on top of them.

const none = { count: 0, logins: [] };
const realFetch = window.fetch;
const axeFor = dialogAxe(() => dialogEl());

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

// The row's own chips: a CI pill and a second pill, in one flex line that wraps.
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
  axeFor.reset();
});

const dialogEl = () => document.querySelector('dialog') as HTMLDialogElement;

for (const subject of ['pull-request', 'issue'] as const) {
  for (const width of [390, 768, 1280]) {
    test(`the ${subject} state menu says it changes the state at ${width}px`, async () => {
      await openAt(width, subject);
      const pill = dialogEl().querySelector(
        '#details-state-pill',
      ) as HTMLElement;
      await userEvent.click(pill);
      const menu = page.getByRole('menu', { name: 'Change state' });
      await expect.element(menu).toBeVisible();
      const words = menus[subject].items.map((i) => i.label);
      for (const word of words) {
        await expect
          .element(page.getByRole('menuitem', { name: word }))
          .toBeVisible();
      }
      // The caption is on screen, not only in the accessibility tree.
      expect(
        dialogEl().querySelector('.state-menu-list')?.textContent,
      ).toContain('Change state');

      expect(await axeFor.clean(dialogEl(), AXE_TAGS)).toEqual([]);
      expect(await axeFor.contrastClean(), 'contrast').toEqual([]);
    });
  }
}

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
