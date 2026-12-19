import { afterEach, expect, test } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import { AXE_TAGS, dialogAxe } from './dialog-axe';
import { closeSection } from './features/details/index.js';
import PullRequestDetailsDialog, {
  type ItemTarget,
} from './PullRequestDetailsDialog.svelte';

// The pop-up's footer (the action buttons) stays on screen however tall the
// header is: the body scrolls instead. Ticket #6815.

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
const body = (words: number) => ({
  description: {
    text: 'A long description. '.repeat(words),
    truncated: false,
    edited: false,
    reactions: { thumbsUp: none, thumbsDown: none },
  },
  comments: [],
  commentCount: 0,
  commentsTruncated: false,
});

const realFetch = window.fetch;

function serve(words: number, gate?: Promise<void>) {
  window.fetch = (async () => {
    await gate;
    return new Response(JSON.stringify(body(words)), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as unknown as typeof fetch;
}

function el(tag: string, text: string, className = '') {
  const node = document.createElement(tag);
  node.textContent = text;
  if (className) node.className = className;
  return node;
}

// The footer's controls as Dashboard.svelte builds them: the app's own
// row-action buttons, the first one primary, Close last.
function button(name: string, className = 'row-action') {
  const node = el('button', name, className);
  node.setAttribute('type', 'button');
  return node;
}

// The tallest header: a status with its hint, the update-branch option, a
// failed-action line, and a full set of actions.
function tallChrome() {
  const status = el('div', '');
  status.append(
    el('strong', 'Conflict not confirmed'),
    el(
      'p',
      'Auto-merge stopped because the branch has a conflict that could not be confirmed. Resolve it on the forge, then update the branch here.',
    ),
  );
  const option = document.createElement('label');
  const box = document.createElement('input');
  box.type = 'checkbox';
  option.append(box, ' Update branch automatically');
  const feedback = el(
    'p',
    'Could not update the branch: the forge said it is out of date.',
    'row-feedback',
  );
  const first = button(
    'Enable auto-merge',
    'row-action details-action-primary',
  );
  return {
    status,
    feedback,
    option,
    actions: [
      first,
      button('Update branch'),
      button('Rebase'),
      closeSection(button('Close', 'row-action close')),
    ],
  };
}

async function openWith(
  width: number,
  height: number,
  words = 400,
  chrome: ReturnType<typeof tallChrome> | null = tallChrome(),
) {
  serve(words);
  await page.viewport(width, height);
  document.body.style.minHeight = '0';
  const screen = await render(PullRequestDetailsDialog);
  if (chrome) screen.component.setChrome(chrome);
  screen.component.open(TARGET, 'none');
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
  test(`the actions are fully on screen at ${width}x${height}`, async () => {
    await openWith(width, height);
    const dialog = document.querySelector('dialog') as HTMLDialogElement;
    // Every control in the footer, whatever the state offers.
    const controls = [
      ...dialog.querySelectorAll<HTMLElement>('.details-footer button'),
    ];
    expect(controls).toHaveLength(4);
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

for (const width of [390, 768, 1280]) {
  test(`Close sits apart, under a divider, away from the corner at ${width}px`, async () => {
    await openWith(width, 800);
    const section = dialogEl().querySelector(
      '.details-actions section',
    ) as HTMLElement;
    const box = section.getBoundingClientRect();
    expect(getComputedStyle(section).borderTopWidth).toBe('1px');
    const others = [
      ...dialogEl().querySelectorAll<HTMLElement>('.details-actions > button'),
    ];
    expect(others).toHaveLength(3);
    for (const node of others) {
      expect(
        node.getBoundingClientRect().bottom,
        `${node.textContent} is above the section`,
      ).toBeLessThanOrEqual(box.top);
    }
    const close = section.querySelector('button') as HTMLElement;
    const at = close.getBoundingClientRect();
    // Left aligned: the dismiss corner on the right stays empty.
    expect(at.left - box.left).toBeLessThan(1);
    expect(box.right - at.right).toBeGreaterThan(at.width);
    expect(dialogEl().scrollWidth).toBeLessThanOrEqual(dialogEl().clientWidth);
  });
}

for (const width of [390, 1280]) {
  test(`the tall pop-up passes axe at ${width}px`, async () => {
    await openWith(width, 700);
    const axeFor = dialogAxe(() => dialogEl());
    expect(await axeFor.clean(dialogEl(), AXE_TAGS)).toEqual([]);
    // axe skips contrast inside a modal dialog; the helper checks a copy.
    expect(await axeFor.contrastClean(), 'contrast').toEqual([]);
  });
}

const dialogEl = () => document.querySelector('dialog') as HTMLDialogElement;

// A failed action is a note at the top of the body, in the notice's place
// beside the status, not a line above the footer (#7283).
for (const width of [390, 1280]) {
  test(`a failure line sits above the description, not above the footer, at ${width}px`, async () => {
    await openWith(width, 701);
    const line = dialogEl().querySelector('.row-feedback') as HTMLElement;
    await expect.element(line).toBeVisible();
    const body = dialogEl().querySelector('.details-body') as HTMLElement;
    const footer = dialogEl().querySelector('.details-footer') as HTMLElement;
    expect(line.getBoundingClientRect().bottom).toBeLessThanOrEqual(
      body.getBoundingClientRect().top + 1,
    );
    expect(line.getBoundingClientRect().bottom).toBeLessThan(
      footer.getBoundingClientRect().top,
    );
  });
}

test('a long description still grows the dialog on a desktop', async () => {
  await openWith(1280, 1000, 4000, null);
  const body = dialogEl().querySelector('.details-body') as HTMLElement;
  // Capped at 92dvh (920px), not collapsed to the body's floor.
  expect(dialogEl().getBoundingClientRect().height).toBeGreaterThan(850);
  expect(body.clientHeight).toBeGreaterThan(600);
  expect(body.scrollHeight).toBeGreaterThan(body.clientHeight);
});

test('the dialog is as tall loading as loaded for a short description', async () => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  serve(3, gate);
  await page.viewport(1280, 1000);
  const screen = await render(PullRequestDetailsDialog);
  screen.component.open(TARGET, 'none');
  await expect.element(page.getByRole('dialog')).toBeVisible();
  const loading = dialogEl().getBoundingClientRect().height;
  release();
  await expect
    .poll(() => document.querySelector('.details-skeleton'))
    .toBeNull();
  expect(dialogEl().getBoundingClientRect().height).toBe(loading);
});

// A guard for #3271, not for #6815: on a short screen (height <= 500px) the
// footer stays reachable by scrolling the dialog. It passes without the fix.
test('a short landscape screen can scroll the dialog to a fully visible footer', async () => {
  await openWith(800, 360);
  const dialog = dialogEl();
  dialog.scrollTop = dialog.scrollHeight;
  const footer = dialog.querySelector('.details-footer') as HTMLElement;
  const box = footer.getBoundingClientRect();
  expect(box.bottom).toBeLessThanOrEqual(window.innerHeight);
  expect(box.top).toBeGreaterThanOrEqual(0);
  for (const node of footer.querySelectorAll('a[href], button')) {
    expect(node.getBoundingClientRect().bottom).toBeLessThanOrEqual(
      window.innerHeight,
    );
  }
});

test('a release pop-up, with no chrome, keeps its reference link on screen', async () => {
  const notes = body(400).description;
  window.fetch = (async () =>
    new Response(JSON.stringify({ name: 'v1.0.0', notes }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    })) as unknown as typeof fetch;
  await page.viewport(390, 400);
  const screen = await render(PullRequestDetailsDialog);
  screen.component.setChrome({
    status: null,
    feedback: null,
    option: null,
    actions: [],
  });
  screen.component.open(
    {
      subject: 'release',
      forge: 'alpha',
      repo: 'acme/widgets',
      tag: 'v1.0.0',
      title: 'v1.0.0',
      url: 'https://example.com/acme/widgets/releases/tag/v1.0.0',
    },
    'none',
  );
  await expect.element(page.getByRole('dialog')).toBeVisible();
  await expect
    .poll(() => document.querySelector('.details-skeleton'))
    .toBeNull();
  const link = dialogEl().querySelector('a.ref-link') as HTMLElement;
  const box = link.getBoundingClientRect();
  expect(box.bottom).toBeLessThanOrEqual(window.innerHeight);
  expect(box.height).toBeGreaterThanOrEqual(44);
  expect(dialogEl().scrollHeight).toBeLessThanOrEqual(dialogEl().clientHeight);
});
