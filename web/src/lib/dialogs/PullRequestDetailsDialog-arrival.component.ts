import { afterEach, expect, test } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import { type LinkedPullRequest, linkedFold } from '../linked-pull-requests';
import { relatedBandData } from '../ui/related-band';
import PullRequestDetailsDialog, {
  type ItemTarget,
} from './PullRequestDetailsDialog.svelte';

// A linked pill being tapped must not move when the description, or the
// comments after it, arrive (#9084).

const link: LinkedPullRequest = {
  forge: 'alpha',
  repo: 'acme/widgets',
  number: 7,
  draft: false,
  pageUrl: '/pull-requests.html?pr=alpha/acme/widgets/7',
  ci: 'none',
  checks: { passed: 0, running: 0, waiting: 0, failed: 0 },
  awaitingWorkflowApproval: false,
};

const none = { count: 0, logins: [] };
const answer = (extra: object = {}) =>
  new Response(
    JSON.stringify({
      description: {
        text: 'A long description. '.repeat(60),
        truncated: false,
        edited: false,
        reactions: { thumbsUp: none, thumbsDown: none },
      },
      comments: [],
      commentCount: 0,
      commentsTruncated: false,
      ...extra,
    }),
    { status: 200, headers: { 'Content-Type': 'application/json' } },
  );

const comment = {
  id: 'c1',
  author: { login: 'alice', avatarUrl: '', url: '' },
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: null,
  edited: false,
  truncated: false,
  text: 'A comment that takes some room. '.repeat(10),
  reactions: { thumbsUp: none, thumbsDown: none },
};

const realFetch = window.fetch;

// The live read waits until the test lets it go. The kept copy is either not
// there, or a partial one: the description with the comments still to come.
function serve(partial: boolean, fails = false) {
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  window.fetch = (async (input: RequestInfo | URL) => {
    if (String(input).includes('cached=true')) {
      return partial
        ? answer({ partial: true })
        : new Response('{}', { status: 404 });
    }
    await held;
    if (fails) return new Response('{"error":"nope"}', { status: 400 });
    return answer({ commentCount: 1, comments: [comment] });
  }) as unknown as typeof fetch;
  return () => release();
}

afterEach(() => {
  window.fetch = realFetch;
  document.querySelector('dialog')?.close();
  document.body.style.minHeight = '';
  localStorage.removeItem('related-band-open');
});

// Numbers differ per test, so no test reads another's cached details.
let number = 9084;

async function open(
  subject: 'pull-request' | 'issue',
  width: number,
  height: number,
  { partial = false, atRelated = false, fails = false } = {},
) {
  const release = serve(partial, fails);
  localStorage.setItem('related-band-open', 'true');
  await page.viewport(width, height);
  document.body.style.minHeight = '0';
  number += 1;
  const target = {
    forge: 'alpha',
    repo: 'acme/widgets',
    title: 'Teach the widget to spin',
    url: `https://example.com/acme/widgets/pull/${number}`,
    subject,
    number,
    kind: 'regular',
  } as ItemTarget;
  const screen = await render(PullRequestDetailsDialog);
  screen.component.open(target, 'none', '', false, atRelated);
  screen.component.setFoundRelated(
    relatedBandData(
      'issue',
      { closes: [link] },
      { closes: linkedFold('k', 'acme/widgets', [link]) },
    ),
  );
  await expect.element(page.getByRole('dialog')).toBeVisible();
  await document.fonts.ready;
  return Object.assign(release, { screen, target });
}

// Where the pill is on screen, or null while there is none to tap.
function pillTop() {
  const pill = document.querySelector<HTMLElement>('.related-band a[href]');
  return pill?.checkVisibility() ? pill.getBoundingClientRect().top : null;
}

const description = () => document.querySelector('.markdown');
const reading = () =>
  document.querySelector('dialog')?.textContent?.includes('Loading comments');

for (const subject of ['pull-request', 'issue'] as const) {
  for (const [width, height] of [
    [390, 700],
    [844, 390],
    [768, 900],
    [1280, 900],
  ] as const) {
    test(`the ${subject} pills stay put when the description arrives at ${width}x${height}`, async () => {
      const release = await open(subject, width, height);
      const before = pillTop();
      release();
      await expect.poll(description).not.toBeNull();
      await expect.poll(pillTop).not.toBeNull();
      // Off the phone sheet they are there from the start.
      if (width > 760 && height > 500) expect(before).not.toBeNull();
      if (before !== null) expect(pillTop()).toBe(before);
    });
  }

  test(`the ${subject} pills stay put when the comments arrive after the description`, async () => {
    const release = await open(subject, 390, 700, { partial: true });
    await expect.poll(description).not.toBeNull();
    const before = pillTop();
    release();
    await expect.poll(reading).toBe(false);
    await expect.poll(pillTop).not.toBeNull();
    if (before !== null) expect(pillTop()).toBe(before);
  });
}

test('opening at Related lands on it once the comments are in', async () => {
  const release = await open('pull-request', 390, 700, {
    partial: true,
    atRelated: true,
  });
  await expect.poll(description).not.toBeNull();
  release();
  await expect
    .poll(() => document.activeElement?.className)
    .toContain('related-head-button');
});

const active = () => document.activeElement;
const headHasFocus = () => active()?.className.includes('related-head-button');
const sheetScroll = () => document.querySelector('.details-scroll');
const shownPill = () =>
  document.querySelector<HTMLAnchorElement>('.related-band a[href]');
const settled = () => new Promise((resolve) => setTimeout(resolve, 100));

test('a partial read left behind does not hide the next band', async () => {
  const first = await open('pull-request', 390, 700);
  first();
  await expect.poll(description).not.toBeNull();
  const { screen, target } = first;
  // Waits for the close event. Left queued, it lands after the next open and
  // drops that open's reads.
  await screen.component.close();

  serve(true);
  number += 1;
  screen.component.open({ ...target, number }, 'none');
  await expect.poll(reading).toBe(true);
  await screen.component.close();

  serve(false);
  screen.component.open(target, 'none');
  screen.component.setFoundRelated(
    relatedBandData(
      'issue',
      { closes: [link] },
      { closes: linkedFold('k', 'acme/widgets', [link]) },
    ),
  );
  await expect.poll(pillTop).not.toBeNull();
});

test('a wide screen lands on Related without waiting for comments', async () => {
  await open('pull-request', 1280, 900, { partial: true, atRelated: true });
  await expect.poll(headHasFocus).toBe(true);
  expect(reading()).toBe(true);
});

test('a reader who tabbed on during a slow read is left there', async () => {
  const release = await open('pull-request', 1280, 900, { atRelated: true });
  shownPill()?.focus();
  release();
  await expect.poll(description).not.toBeNull();
  await settled();
  expect(active()).toBe(shownPill());
});

test('a reader who scrolled the sheet while waiting is left there', async () => {
  const release = await open('pull-request', 390, 700, {
    partial: true,
    atRelated: true,
  });
  await expect.poll(description).not.toBeNull();
  const scroll = sheetScroll() as HTMLElement;
  scroll.scrollTop = 80;
  release();
  await expect.poll(reading).toBe(false);
  await settled();
  expect(headHasFocus()).toBe(false);
  expect(scroll.scrollTop).toBe(80);
});

test('loading again does not take away a band already shown', async () => {
  const release = await open('pull-request', 390, 700, { fails: true });
  release();
  await expect.element(page.getByRole('alert')).toBeVisible();
  shownPill()?.focus();
  expect(active()).toBe(shownPill());

  serve(false);
  release.screen.component.reload();
  await settled();
  expect(pillTop()).not.toBeNull();
  expect(active()).toBe(shownPill());
});
