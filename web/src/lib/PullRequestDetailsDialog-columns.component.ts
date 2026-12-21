import { afterEach, expect, test } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import { AXE_TAGS, dialogAxe } from './dialog-axe';
import PullRequestDetailsDialog, {
  type ItemTarget,
} from './PullRequestDetailsDialog.svelte';

// Two columns on a wide screen (#6179): description and comments on the left,
// a 340px column of status, related items, automation and the primary action
// on the right. Below 900px, and on a short window, it is the one column.

const none = { count: 0, logins: [] };
const realFetch = window.fetch;

function serve() {
  window.fetch = (async () =>
    new Response(
      JSON.stringify({
        description: {
          text: 'A long description. '.repeat(300),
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

function button(name: string, className = 'row-action') {
  const node = document.createElement('button');
  node.type = 'button';
  node.textContent = name;
  node.className = className;
  return node;
}

function chip(text: string) {
  const node = document.createElement('span');
  node.className = 'details-state';
  node.textContent = text;
  return node;
}

async function openAt(width: number, height: number) {
  serve();
  await page.viewport(width, height);
  document.body.style.minHeight = '0';
  const screen = await render(PullRequestDetailsDialog);
  const target: ItemTarget = {
    forge: 'alpha',
    repo: 'acme/widgets',
    title: 'chore(deps): bump a thing',
    url: 'https://example.com/acme/widgets/pull/199',
    subject: 'pull-request',
    number: 199,
    kind: 'regular',
    status: {
      state: chip('Passed'),
      attributes: document.createElement('div'),
    },
  };
  screen.component.open(target, 'none');
  const autoUpdate = document.createElement('div');
  autoUpdate.textContent = 'Auto-update';
  screen.component.setChrome({
    status: null,
    feedback: null,
    option: null,
    autoUpdate,
    actions: [
      button('Merge', 'row-action details-action-primary'),
      button('Close pull request', 'row-action close'),
    ],
  });
  await expect.element(page.getByRole('dialog')).toBeVisible();
  await expect
    .poll(() => document.querySelector('.details-skeleton'))
    .toBeNull();
  await document.fonts.ready;
}

afterEach(() => {
  window.fetch = realFetch;
  document.querySelector('dialog')?.close();
  document.body.style.minHeight = '';
});

const dialogEl = () => document.querySelector('dialog') as HTMLDialogElement;
const part = (selector: string) =>
  dialogEl().querySelector(selector) as HTMLElement;
const box = (selector: string) => part(selector).getBoundingClientRect();

for (const [width, height] of [
  [900, 800],
  [1280, 900],
  [2560, 1440],
] as const) {
  test(`the dialog has two columns at ${width}x${height}`, async () => {
    await openAt(width, height);
    const dialog = dialogEl().getBoundingClientRect();
    expect(dialog.width).toBeCloseTo(Math.min(1060, 0.94 * width), 0);

    const header = box('.details-header');
    const body = box('.details-body');
    const side = box('.details-side-top');
    // The header spans both columns, above them.
    expect(header.width).toBeCloseTo(dialog.width - 2, 0);
    expect(body.top).toBeGreaterThanOrEqual(header.bottom - 1);
    expect(side.top).toBeGreaterThanOrEqual(header.bottom - 1);
    // The description on the left, the 340px column on the right.
    expect(side.width).toBeCloseTo(340, 0);
    expect(body.right).toBeLessThanOrEqual(side.left + 1);
    expect(body.left).toBeCloseTo(dialog.left + 1, 0);
    expect(side.right).toBeCloseTo(dialog.right - 1, 0);
    expect(
      Math.abs(body.bottom - box('.details-side-bottom').bottom),
    ).toBeLessThanOrEqual(1);
    expect(Math.abs(body.top - side.top)).toBeLessThanOrEqual(1);

    // What belongs to the status is in the right column, not the header.
    for (const selector of [
      '.details-state',
      '.details-automation',
      '.details-footer',
    ]) {
      const inside = part(selector).getBoundingClientRect();
      expect(inside.left, selector).toBeGreaterThanOrEqual(side.left - 1);
    }
    expect(part('.details-header').querySelector('.details-state')).toBeNull();
    // The primary action is pinned to the bottom of that column.
    expect(box('.details-footer').bottom).toBeCloseTo(body.bottom, 0);

    expect(
      document.documentElement.scrollWidth,
      'no overflow',
    ).toBeLessThanOrEqual(width);
  });
}

test('each column scrolls on its own', async () => {
  await openAt(1280, 600);
  const body = part('.details-body');
  expect(body.scrollHeight, 'description scrolls').toBeGreaterThan(
    body.clientHeight,
  );
  expect(getComputedStyle(part('.details-side-top')).overflowY).toBe('auto');
  const footer = box('.details-footer');
  expect(footer.bottom).toBeLessThanOrEqual(600);
});

test('the description reads at 14.5px with prose within 75ch', async () => {
  await openAt(1280, 900);
  const markdown = part('.markdown');
  expect(getComputedStyle(markdown).fontSize).toBe('14.5px');
  const probe = document.createElement('p');
  probe.style.cssText = 'width:75ch;position:absolute;visibility:hidden';
  markdown.append(probe);
  const cap = probe.getBoundingClientRect().width;
  probe.remove();
  const paragraph = markdown.querySelector('p') as HTMLElement;
  expect(paragraph.getBoundingClientRect().width).toBeLessThanOrEqual(cap + 1);
  expect(paragraph.getBoundingClientRect().width).toBeGreaterThan(300);
});

for (const [width, height] of [
  [899, 900],
  [768, 900],
  [390, 800],
  [1280, 500],
] as const) {
  test(`it is one column at ${width}x${height}`, async () => {
    await openAt(width, height);
    const header = box('.details-header');
    const body = box('.details-body');
    expect(body.top).toBeGreaterThanOrEqual(header.bottom - 1);
    expect(
      part('.details-header').querySelector('.details-state'),
    ).not.toBeNull();
    if (width <= 760 || height <= 500) {
      // The phone sheet (#6180): Related and the automation card follow the
      // description inside the one scroll area, above the bottom bar.
      expect(box('.details-automation').top).toBeGreaterThanOrEqual(
        body.bottom - 1,
      );
      expect(box('.details-footer').top).toBeGreaterThanOrEqual(
        box('.details-scroll').bottom - 1,
      );
    } else {
      // Stacked: the automation card sits above the description.
      expect(box('.details-automation').bottom).toBeLessThanOrEqual(
        body.top + 1,
      );
      expect(box('.details-footer').top).toBeGreaterThanOrEqual(
        body.bottom - 1,
      );
    }
    expect(getComputedStyle(part('.markdown')).fontSize).toBe('13.5px');
  });
}

test('the one column is 720px wide below 900px', async () => {
  await openAt(800, 900);
  expect(dialogEl().getBoundingClientRect().width).toBeCloseTo(720, 0);
});

test('the dialog follows a window resized across 900px', async () => {
  await openAt(1280, 900);
  expect(part('.details-side-top').contains(part('.details-state'))).toBe(true);
  await page.viewport(800, 900);
  await expect
    .poll(() => part('.details-header').contains(part('.details-state')))
    .toBe(true);
  await page.viewport(1280, 900);
  await expect
    .poll(() => part('.details-side-top').contains(part('.details-state')))
    .toBe(true);
});

for (const [width, height] of [
  [900, 800],
  [1280, 900],
  [768, 900],
  [390, 800],
] as const) {
  test(`the dialog passes axe at ${width}x${height}`, async () => {
    await openAt(width, height);
    const axeFor = dialogAxe(() => dialogEl());
    expect(await axeFor.clean(dialogEl(), AXE_TAGS)).toEqual([]);
    expect(await axeFor.contrastClean(), 'contrast').toEqual([]);
  });
}
