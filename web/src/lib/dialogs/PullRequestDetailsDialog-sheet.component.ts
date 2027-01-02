import { afterEach, expect, test } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import { type LinkedPullRequest, linkedFold } from '../linked-pull-requests';
import { relatedBandData } from '../ui/related-band';
import { AXE_TAGS, dialogAxe } from './dialog-axe';
import PullRequestDetailsDialog, {
  type ItemTarget,
} from './PullRequestDetailsDialog.svelte';

// The phone sheet (#6180): the dialog fills the screen below 760px wide, and
// on a short screen (a phone held sideways) whatever its width.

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

function action(name: string, className = 'row-action') {
  const node = document.createElement('button');
  node.type = 'button';
  node.textContent = name;
  node.className = className;
  return node;
}

async function openAt(width: number, height: number) {
  serve();
  await page.viewport(width, height);
  document.body.style.minHeight = '0';
  const screen = await render(PullRequestDetailsDialog);
  screen.component.setChrome({
    status: null,
    feedback: null,
    option: null,
    actions: [
      action('Enable auto-merge', 'row-action details-action-primary'),
      action('Close', 'row-action close'),
    ],
  });
  screen.component.open(TARGET, 'none');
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

function fills() {
  const box = dialogEl().getBoundingClientRect();
  return {
    left: box.left,
    top: box.top,
    width: box.width,
    height: box.height,
  };
}

for (const [width, height] of [
  [390, 700],
  [481, 700],
  [600, 800],
  [760, 900],
  [844, 390],
  [1280, 400],
] as const) {
  test(`the dialog fills the screen at ${width}x${height}`, async () => {
    await openAt(width, height);
    expect(fills()).toEqual({ left: 0, top: 0, width, height });
    const scroll = dialogEl().querySelector('.details-scroll') as HTMLElement;
    expect(scroll.scrollHeight, 'the one scroll area scrolls').toBeGreaterThan(
      scroll.clientHeight,
    );
    const footer = dialogEl().querySelector('.details-footer') as HTMLElement;
    expect(footer.getBoundingClientRect().bottom).toBeLessThanOrEqual(height);
    expect(
      document.documentElement.scrollWidth,
      'no overflow',
    ).toBeLessThanOrEqual(width);
  });
}

for (const [width, height] of [
  [761, 700],
  [1280, 700],
] as const) {
  test(`the dialog stays a centred dialog at ${width}x${height}`, async () => {
    await openAt(width, height);
    const box = fills();
    expect(box.width).toBeLessThan(width);
    expect(box.top).toBeGreaterThan(0);
  });
}

for (const [width, height] of [
  [600, 800],
  [844, 390],
] as const) {
  test(`the sheet passes axe at ${width}x${height}`, async () => {
    await openAt(width, height);
    const axeFor = dialogAxe(() => dialogEl());
    expect(await axeFor.clean(dialogEl(), AXE_TAGS)).toEqual([]);
    expect(await axeFor.contrastClean(), 'contrast').toEqual([]);
  });
}

// One scroll area (#6180): below the header and above the bottom bar, the
// note, the description, Related and the Automation card scroll together.

const relatedLink: LinkedPullRequest = {
  forge: 'alpha',
  repo: 'acme/widgets',
  number: 7,
  draft: false,
  pageUrl: '/pull-requests.html?pr=alpha/acme/widgets/7',
  ci: 'none',
  checks: { passed: 0, running: 0, waiting: 0, failed: 0 },
  awaitingWorkflowApproval: false,
};

function el(tag: string, text: string, className = '') {
  const node = document.createElement(tag);
  node.textContent = text;
  if (className) node.className = className;
  return node;
}

async function openRich(width: number, height: number) {
  serve();
  await page.viewport(width, height);
  document.body.style.minHeight = '0';
  const opener = el('button', 'Open the pull request');
  document.body.append(opener);
  opener.focus();
  const screen = await render(PullRequestDetailsDialog);
  screen.component.open(TARGET, 'none');
  screen.component.setChrome({
    status: el('div', 'Merge is locked: checks are still running.'),
    feedback: el('div', 'Could not update the branch.'),
    option: null,
    autoUpdate: el('div', 'Auto-update'),
    actions: [action('Merge', 'row-action details-action-primary')],
  });
  // Opening clears the band a reference found, so it is set after.
  screen.component.setFoundRelated(
    relatedBandData(
      'issue',
      { closes: [relatedLink] },
      { closes: linkedFold('k', 'acme/widgets', [relatedLink]) },
    ),
  );
  await expect.element(page.getByRole('dialog')).toBeVisible();
  await expect
    .poll(() => document.querySelector('.details-skeleton'))
    .toBeNull();
  await document.fonts.ready;
  return opener;
}

const part = (selector: string) =>
  dialogEl().querySelector(selector) as HTMLElement;
const top = (selector: string) => part(selector).getBoundingClientRect().top;

const scrollers = () =>
  [...dialogEl().querySelectorAll<HTMLElement>('*')].filter((node) => {
    const { overflowY } = getComputedStyle(node);
    return (
      (overflowY === 'auto' || overflowY === 'scroll') &&
      node.scrollHeight > node.clientHeight
    );
  });

for (const [width, height] of [
  [390, 600],
  [600, 700],
  [844, 390],
] as const) {
  test(`only the header and the bottom bar stay fixed at ${width}x${height}`, async () => {
    await openRich(width, height);
    const scroll = part('.details-scroll');
    expect(scrollers(), 'one scroll area').toEqual([scroll]);
    for (const selector of [
      '.details-status-block',
      '.details-feedback',
      '.details-body',
      '.related-band',
      '.details-automation',
    ]) {
      expect(scroll.contains(part(selector)), selector).toBe(true);
    }
    for (const selector of ['.details-header', '.details-footer']) {
      expect(scroll.contains(part(selector)), selector).toBe(false);
    }
  });

  test(`the scroll area runs note, description, Related, Automation at ${width}x${height}`, async () => {
    await openRich(width, height);
    const order = [
      '.details-status-block',
      '.details-feedback',
      '.details-body',
      '.related-band',
      '.details-automation',
    ].map(top);
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(new Set(order).size).toBe(order.length);
  });
}

test('the close button and the bottom bar are 44px targets on a phone', async () => {
  await openRich(390, 700);
  const close = part('.details-close').getBoundingClientRect();
  expect(close.width).toBeGreaterThanOrEqual(44);
  expect(close.height).toBeGreaterThanOrEqual(44);
  const primary = part('.details-action-primary').getBoundingClientRect();
  expect(primary.height).toBeGreaterThanOrEqual(44);
  expect(part('.details-footer').getBoundingClientRect().bottom).toBe(700);
});

test('a bar with nothing in it is not drawn', async () => {
  await openAt(390, 700);
  const screen = await render(PullRequestDetailsDialog);
  void screen;
  document.querySelectorAll('dialog').forEach((d) => {
    d.close();
  });
  const empty = await render(PullRequestDetailsDialog);
  empty.component.setChrome({
    status: null,
    feedback: null,
    option: null,
    actions: [],
  });
  empty.component.open(TARGET, 'none');
  await expect
    .poll(() => document.querySelectorAll('dialog[open]').length)
    .toBe(1);
  const open = document.querySelector('dialog[open]') as HTMLElement;
  const footer = open.querySelector('.details-footer') as HTMLElement;
  expect(getComputedStyle(footer).display).toBe('none');
});

test('Escape closes the sheet and focus goes back to what opened it', async () => {
  const opener = await openRich(390, 700);
  await userEvent.keyboard('{Escape}');
  await expect.poll(() => dialogEl().open).toBe(false);
  expect(document.activeElement).toBe(opener);
  opener.remove();
});

// A modal dialog makes the rest of the page inert, so Tab wraps through the
// sheet (and, after its last control, the browser's own UI) and never lands
// on the page behind it.
test('Tab never reaches the page behind the sheet', async () => {
  const opener = await openRich(390, 700);
  const behind = () =>
    document.activeElement !== document.body &&
    !dialogEl().contains(document.activeElement);
  for (let i = 0; i < 25; i++) {
    await userEvent.keyboard('{Tab}');
    expect(behind(), `tab ${i}`).toBe(false);
  }
  for (let i = 0; i < 25; i++) {
    await userEvent.keyboard('{Shift>}{Tab}{/Shift}');
    expect(behind(), `shift-tab ${i}`).toBe(false);
  }
  opener.remove();
});

test('the scroll area scrolls to the bottom and the bar stays in view', async () => {
  await openRich(390, 600);
  const scroll = part('.details-scroll');
  scroll.scrollTop = scroll.scrollHeight;
  expect(
    part('.details-automation').getBoundingClientRect().bottom,
  ).toBeLessThanOrEqual(
    part('.details-footer').getBoundingClientRect().top + 1,
  );
  expect(dialogEl().scrollTop).toBe(0);
});
