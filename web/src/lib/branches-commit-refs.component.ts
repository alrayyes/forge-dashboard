import axe from 'axe-core';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import Branches from '../routes/(app)/+page.svelte';
import { resetDashboardRead } from './dashboard-read.svelte.js';
import '../style.css';

// The numbers in a Main branches row's commit subject open the read-only
// dialog on a plain click and stay forge links otherwise (#6150).

const realFetch = window.fetch;
const repo = 'https://example.test/o/a-repository-with-a-long-name';
const full = 'd98f3c2a41b0e7c6f5d4a3b2c1d0e9f8a7b6c5d4';
const NO_ITEM = 'the forge has no issue or pull request #404';

const body = {
  generatedAt: new Date().toISOString(),
  forges: [],
  branches: [
    {
      forge: 'foundry',
      fullName: 'o/a-repository-with-a-long-name',
      url: repo,
      branch: 'main',
      status: 'passed',
      commit: {
        sha: 'd98f3c2',
        fullSha: full,
        url: `${repo}/commit/${full}`,
        subject: 'fix: a change (#404), see other/repo#5',
        author: 'somebody',
        committedAt: new Date().toISOString(),
      },
      failingJobs: [],
      finishedAt: new Date().toISOString(),
      durationSeconds: 60,
      runUrl: 'https://example.test/run/1',
      checks: {},
      latestRelease: null,
      staleSince: null,
    },
  ],
};

let asked: string[];
let followed: boolean[];

// Runs after the page's own handler: records whether the click was left to the
// browser, then stops it so the test frame opens no tab.
const watch = (event: MouseEvent) => {
  if (!(event.target as Element).closest('a')) return;
  followed.push(!event.defaultPrevented);
  event.preventDefault();
};

beforeEach(() => {
  asked = [];
  followed = [];
  window.fetch = ((input: RequestInfo | URL) => {
    const at = String(input instanceof Request ? input.url : input);
    asked.push(at);
    if (at.includes('/api/v1/main-branches'))
      return Promise.resolve(new Response(JSON.stringify(body)));
    return Promise.resolve(
      new Response(JSON.stringify({ error: NO_ITEM }), { status: 404 }),
    );
  }) as typeof fetch;
  window.addEventListener('click', watch);
});

afterEach(() => {
  window.removeEventListener('click', watch);
  window.fetch = realFetch;
  resetDashboardRead();
  document.documentElement.removeAttribute('data-theme');
});

async function draw(width: number) {
  await page.viewport(width, 844);
  const screen = await render(Branches);
  await expect
    .poll(() => screen.container.querySelector('.commit-copy'))
    .not.toBeNull();
  const ref = screen.getByRole('link', { name: /^#404 in / });
  await expect.element(ref).toBeInTheDocument();
  return { screen, ref, el: ref.element() as HTMLAnchorElement };
}

const dialogOpen = () => document.querySelector('dialog[open]') !== null;
const itemReads = () => asked.filter((at) => at.includes('number=404'));

test("the number links to the item in the branch's repository", async () => {
  const { screen, el } = await draw(1280);
  expect(el.href).toBe(`${repo}/issues/404`);
  expect(el.target).toBe('_blank');
  expect(el.textContent).toBe('#404');
  expect(
    screen.container
      .querySelector('.mb-meta')
      ?.textContent?.replace(/\s+/g, ' ')
      .trim(),
  ).toContain('fix: a change (#404), see other/repo#5 by somebody');
  expect(screen.container.querySelectorAll('.mb-ref')).toHaveLength(1);
  // Nothing is read about the item until it is asked for.
  expect(itemReads()).toEqual([]);
});

test('a plain click opens the dialog, which says there is no such item, and close returns focus', async () => {
  const { screen, ref, el } = await draw(1280);
  await ref.click();
  expect(followed).toEqual([false]);
  expect(dialogOpen()).toBe(true);
  await expect
    .poll(() => screen.getByRole('alert').element().textContent)
    .toContain(NO_ITEM);

  await userEvent.keyboard('{Escape}');
  await expect.poll(dialogOpen).toBe(false);
  await expect.poll(() => document.activeElement).toBe(el);
});

test('Enter opens the dialog', async () => {
  const { el } = await draw(1280);
  el.focus();
  await userEvent.keyboard('{Enter}');
  expect(followed).toEqual([false]);
  await expect.poll(dialogOpen).toBe(true);
});

test.each(['ctrlKey', 'metaKey', 'shiftKey'])(
  'a click with %s is left to the browser',
  async (key) => {
    const { el } = await draw(1280);
    el.dispatchEvent(
      new MouseEvent('click', { bubbles: true, cancelable: true, [key]: true }),
    );
    expect(followed).toEqual([true]);
    expect(dialogOpen()).toBe(false);
  },
);

// The height over which a tap at the target's middle column lands on it.
function reach(target: Element) {
  target.scrollIntoView({ block: 'center' });
  const box = target.getBoundingClientRect();
  const x = box.left + box.width / 2;
  let hit = 0;
  for (let y = box.top - 40; y < box.bottom + 40; y += 1) {
    if (target.contains(document.elementFromPoint(x, y))) hit += 1;
  }
  return hit;
}

test('on a phone the number reaches 44px and takes no room from the hash', async () => {
  const { screen, el } = await draw(390);
  const one = (s: string) => screen.container.querySelector(s) as Element;
  expect(el.getBoundingClientRect().width).toBeGreaterThanOrEqual(32);
  expect(reach(el)).toBeGreaterThanOrEqual(44);
  expect(reach(one('.commit-link'))).toBeGreaterThanOrEqual(44);
  expect(reach(one('.commit-copy'))).toBeGreaterThanOrEqual(44);
  expect(reach(one('.mb-repo'))).toBeGreaterThanOrEqual(44);
});

test.each([390, 1280])('nothing overflows sideways at %ipx', async (width) => {
  const { el } = await draw(width);
  expect(el.getBoundingClientRect().height).toBeGreaterThanOrEqual(24);
  expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
});

test.each(['light', 'dark'])('axe is clean on the row in %s', async (theme) => {
  document.documentElement.dataset.theme = theme;
  const { screen } = await draw(390);
  const result = await axe.run(
    screen.container.querySelector('.mb-list') as Element,
  );
  expect(result.violations.map((v) => v.id)).toEqual([]);
});
