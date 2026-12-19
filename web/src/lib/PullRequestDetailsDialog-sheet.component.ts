import { afterEach, expect, test } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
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
    const body = dialogEl().querySelector('.details-body') as HTMLElement;
    expect(body.scrollHeight, 'body scrolls').toBeGreaterThan(
      body.clientHeight,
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
