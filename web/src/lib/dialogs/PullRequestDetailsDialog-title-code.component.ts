import { afterEach, beforeEach, expect, test } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import {
  registerForgeCapabilities,
  resetForgeCapabilities,
} from '#lib/data/forges.js';
import { pullRequestDetailsBody } from '../../../../tests/details-body-helper';
import { detailsCache } from '../data/details-cache';
import { dialogAxe } from './dialog-axe';
import PullRequestDetailsDialog from './PullRequestDetailsDialog.svelte';

// Paired backticks in the details pop-up title show as inline code. The
// splitting rules are unit tested in ../features/details/title-code.test.ts;
// this proves the wiring, the look and the layout once. Moved from
// tests/pr-details-title-code.spec.ts (#5931).
// https://github.com/alrayyes/forge-dashboard/issues/3358

const BUMP = 'fix(deps): bump golang from `d9b6a1b` to `dc0963f`';
const PLAIN = 'fix(deps): bump golang from d9b6a1b to dc0963f';

const realFetch = window.fetch;

const dialogEl = () => document.querySelector('dialog') as HTMLDialogElement;
const axeFor = dialogAxe(dialogEl);
const title = () => dialogEl().querySelector('.details-title') as HTMLElement;
const spans = () => [...title().querySelectorAll<HTMLElement>('code')];

async function open(text: string) {
  window.fetch = (async (input: RequestInfo | URL) =>
    String(input).includes('cached=true')
      ? new Response(JSON.stringify({ error: 'nothing kept' }), { status: 404 })
      : new Response(
          JSON.stringify(
            pullRequestDetailsBody({
              description: {
                text: '',
                format: 'markdown',
                truncated: false,
                edited: false,
                reactions: {
                  thumbsUp: { count: 0, logins: [] },
                  thumbsDown: { count: 0, logins: [] },
                },
              },
              comments: [],
              commentCount: 0,
              commentsTruncated: false,
              releaseNotes: null,
            }),
          ),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        )) as typeof fetch;
  registerForgeCapabilities([
    { forge: 'github', capabilities: { label: 'GitHub' } },
  ]);
  const screen = await render(PullRequestDetailsDialog);
  screen.component.open(
    {
      forge: 'github',
      repo: 'alrayyes/forge-dashboard',
      title: text,
      url: 'https://example.com/42',
      subject: 'pull-request',
      number: 42,
      kind: 'regular',
    },
    'none',
  );
  await expect
    .element(page.getByRole('dialog', { name: /^Pull request details/ }))
    .toBeVisible();
}

beforeEach(() => detailsCache.clear());

afterEach(async () => {
  window.fetch = realFetch;
  axeFor.reset();
  resetForgeCapabilities();
  dialogEl()?.close();
  document.documentElement.removeAttribute('data-theme');
  Reflect.deleteProperty(window, '__pwned');
  await page.viewport(1280, 720);
});

for (const [scheme, width] of [
  ['light', 320],
  ['dark', 320],
  ['light', 390],
  ['dark', 390],
] as const) {
  test(`paired backticks show as inline code (${scheme}, ${width}px)`, async () => {
    document.documentElement.setAttribute('data-theme', scheme);
    await page.viewport(width, 740);
    await open(BUMP);

    await expect
      .poll(() => title().textContent?.replace(/\s+/g, ' ').trim())
      .toBe(PLAIN);
    expect(spans().map((s) => s.textContent?.trim())).toEqual([
      'd9b6a1b',
      'dc0963f',
    ]);

    // Monospace face and a tint that differs from the dialog surface.
    const first = getComputedStyle(spans()[0]);
    expect(first.fontFamily).toMatch(/mono/i);
    expect(first.backgroundColor).not.toBe('rgba(0, 0, 0, 0)');

    // A digest never breaks mid-word.
    await expect
      .poll(() => spans().map((el) => el.getClientRects().length))
      .toEqual([1, 1]);

    await expect
      .poll(() => dialogEl().scrollWidth - dialogEl().clientWidth)
      .toBe(0);

    expect(await axeFor.clean()).toEqual([]);
    expect(await axeFor.contrastClean()).toEqual([]);
  });
}

test('the heading reads the span text without the backticks', async () => {
  await open(BUMP);
  await expect
    .element(page.getByRole('heading', { name: PLAIN, exact: true }))
    .toBeVisible();
});

test('a digest in the title never breaks mid-digest', async () => {
  // The title lets long words wrap anywhere; a span must opt out. At phone
  // widths a digest wraps whole to the next line, so the layout test can't
  // see the rule go missing. Pin the rule itself.
  await page.viewport(390, 740);
  await open(BUMP);
  await expect.poll(() => spans().length).toBe(2);
  for (const span of spans()) {
    const style = getComputedStyle(span);
    expect(style.whiteSpace).toBe('nowrap');
    expect(style.overflowWrap).toBe('normal');
  }
});

test('an odd number of backticks shows as typed', async () => {
  await open('bump `a` to `b');
  await expect.poll(() => title().textContent?.trim()).toBe('bump `a` to `b');
  expect(spans()).toHaveLength(0);
});

test('HTML in a title shows as text and injects nothing', async () => {
  await open('x <img src=x onerror="window.__pwned=1"> `<b>y</b>`');
  await expect
    .poll(() => title().textContent?.replace(/\s+/g, ' ').trim())
    .toBe('x <img src=x onerror="window.__pwned=1"> <b>y</b>');
  expect(title().querySelectorAll('img, b')).toHaveLength(0);
  expect((window as unknown as { __pwned?: number }).__pwned).toBeUndefined();
});
