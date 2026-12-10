import axe from 'axe-core';
import { afterEach, expect, test } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import PullRequestDetailsDialog, {
  type ItemTarget,
} from './PullRequestDetailsDialog.svelte';

// The pop-up's footer (the link to the forge and the action buttons) stays on
// screen however tall the header is: the body scrolls instead. Ticket #6815.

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
    text: 'A long description. '.repeat(80),
    truncated: false,
    edited: false,
    reactions: { thumbsUp: none, thumbsDown: none },
  },
  comments: [],
  commentCount: 0,
  commentsTruncated: false,
};

const realFetch = window.fetch;

function el(tag: string, text: string, height?: number) {
  const node = document.createElement(tag);
  node.textContent = text;
  if (height) node.style.minHeight = `${height}px`;
  return node;
}

async function openTall(width: number, height: number) {
  window.fetch = (async () =>
    new Response(JSON.stringify(BODY), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    })) as unknown as typeof fetch;
  await page.viewport(width, height);
  document.body.style.minHeight = '0';
  const screen = await render(PullRequestDetailsDialog);
  screen.component.open(TARGET, 'none');
  // The tallest header: a status chip with its hint, auto-merge stopped, the
  // update-branch row, a failed-action line, and a full set of action buttons.
  const status = el('div', 'Conflict not confirmed', 40);
  status.append(
    el('p', 'Auto-merge stopped on a conflict. Resolve it on the forge.', 60),
  );
  const option = el('label', 'Update branch automatically', 44);
  const feedback = el('p', 'Could not update the branch: it is out of date.');
  const actions = ['Enable auto-merge', 'Update branch', 'Rebase', 'Close'].map(
    (name) => {
      const button = el('button', name, 44);
      button.setAttribute('type', 'button');
      return button;
    },
  );
  screen.component.setChrome({
    status,
    feedback,
    option,
    actions,
  });
  await expect.element(page.getByRole('dialog')).toBeVisible();
  await expect
    .poll(() => document.querySelector('.details-skeleton'))
    .toBeNull();
  await document.fonts.ready;
  return screen;
}

afterEach(() => {
  window.fetch = realFetch;
  document.querySelector('dialog')?.close();
  document.body.style.minHeight = '';
});

function insideViewport(node: Element) {
  const box = node.getBoundingClientRect();
  return {
    top: box.top >= 0,
    bottom: box.bottom <= window.innerHeight,
    height: box.height,
  };
}

for (const [width, height] of [
  [390, 700],
  [768, 700],
  [1280, 700],
] as const) {
  test(`the link to the forge and the actions are fully on screen at ${width}x${height}`, async () => {
    await openTall(width, height);
    const dialog = document.querySelector('dialog') as HTMLDialogElement;
    // Every control in the footer, whatever the state offers.
    const controls = [
      ...dialog.querySelectorAll<HTMLElement>(
        '.details-footer a[href], .details-footer button',
      ),
    ];
    expect(controls).toHaveLength(5);
    for (const node of controls) {
      const where = insideViewport(node);
      expect(where.top, `${node.textContent} top`).toBe(true);
      expect(where.bottom, `${node.textContent} bottom`).toBe(true);
      // The 44px target applies on a phone and tablet (under 761px).
      if (width <= 760) {
        expect(
          where.height,
          `${node.textContent} height`,
        ).toBeGreaterThanOrEqual(44);
      }
    }
    // The dialog never scrolls itself: the body is what scrolls.
    expect(dialog.scrollHeight, 'dialog overflow').toBeLessThanOrEqual(
      dialog.clientHeight,
    );
    const body = dialog.querySelector('.details-body') as HTMLElement;
    if (width <= 480) {
      expect(body.scrollHeight, 'body scrolls').toBeGreaterThan(
        body.clientHeight,
      );
    }
  });
}

test('the tall pop-up passes axe', async () => {
  await openTall(390, 700);
  const result = await axe.run(
    document.querySelector('dialog') as HTMLDialogElement,
    {
      runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'],
      // axe skips contrast inside a modal dialog, and the pop-up's colours are
      // covered by its look test.
      rules: { 'color-contrast': { enabled: false } },
    },
  );
  expect(result.violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
});
