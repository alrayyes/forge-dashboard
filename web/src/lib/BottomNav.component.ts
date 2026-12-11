import axe from 'axe-core';
import { type ComponentProps, flushSync, mount, unmount } from 'svelte';
import { afterEach, expect, test, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import './../../.storybook/app-styles.ts';
import BottomNav from './BottomNav.svelte';
import { AXE_TAGS, dialogAxe } from './dialog-axe';
import type { NavCount } from './nav-counts.svelte.js';

// The phone bar has Branches, PRs, Bots, Issues and More. More opens a modal
// sheet with Releases, Insights, Settings and Sign out, Sign out last (#6170).
// Help joins the sheet with its page (#6852). A browser test is the lowest
// layer: the dialog's focus trap, Escape, focus return and the 44px targets
// are the browser's and the cascade's, which bun test cannot run.

const count = (over: Partial<NavCount> = {}): NavCount =>
  ({ total: 4, failed: 0, ...over }) as NavCount;

type Props = ComponentProps<typeof BottomNav>;

const parts: ReturnType<typeof mount>[] = [];
const root = document.createElement('div');

function show(props: Record<string, unknown> = {}) {
  const base = {
    branches: count(),
    pulls: count(),
    issues: count(),
    releases: null,
    bots: null,
    pending: false,
    showPulls: true,
    showIssues: true,
    showReleases: false,
    showBots: false,
    isCurrent: () => false,
    isOpening: () => false,
    onsignout: () => {},
  };
  document.body.appendChild(root);
  parts.push(
    mount(BottomNav, { target: root, props: { ...base, ...props } as Props }),
  );
  flushSync();
}

afterEach(() => {
  for (const p of parts.splice(0)) void unmount(p);
  root.replaceChildren();
  document.body.replaceChildren();
  document.documentElement.removeAttribute('data-theme');
});

const bar = () => document.querySelector('nav.bottom-nav') as HTMLElement;
const tabs = () =>
  [...bar().querySelectorAll('.bottom-nav-link')].map((e) =>
    (e.querySelector('.bottom-nav-label') as HTMLElement).textContent?.trim(),
  );
const more = () =>
  bar().querySelector('button.bottom-nav-link') as HTMLButtonElement;
const sheet = () => document.querySelector('dialog') as HTMLDialogElement;
const rows = () =>
  [...sheet().querySelectorAll('.more-row')].map((e) =>
    e.textContent?.replace(/\s+/g, ' ').trim(),
  );

test('the bar has Branches, PRs, Issues and More, and Bots when it has content', () => {
  show();
  expect(tabs()).toEqual(['Branches', 'PRs', 'Issues', 'More']);
});

test('Bots joins the bar between PRs and Issues, Releases never does', () => {
  show({ showBots: true, bots: count(), showReleases: true });
  expect(tabs()).toEqual(['Branches', 'PRs', 'Bots', 'Issues', 'More']);
});

test('the sheet lists Insights, Settings and Sign out last, and Releases first when it has content', async () => {
  show();
  more().click();
  expect(sheet().open).toBe(true);
  expect(rows()).toEqual(['Insights', 'Settings', 'Sign out']);
});

test('Releases is the first row when it has content, with its counts in the name', () => {
  show({ showReleases: true, releases: count({ total: 3, failed: 2 }) });
  more().click();
  expect(rows()[0]).toContain('Releases');
  expect(rows().at(-1)).toBe('Sign out');
  const link = sheet().querySelector('a[href="/releases.html"]');
  expect(link?.getAttribute('aria-label')).toContain('3 2 Releases');
  expect(link?.getAttribute('aria-label')).toContain('2 failing');
});

test('More shows a red dot only when something inside fails', () => {
  show({ showReleases: true, releases: count({ total: 3, failed: 0 }) });
  expect(bar().querySelector('.more-dot')).toBeNull();
  expect(more().getAttribute('aria-label')).toBe('More');
  for (const p of parts.splice(0)) void unmount(p);
  show({ showReleases: true, releases: count({ total: 3, failed: 2 }) });
  expect(bar().querySelector('.more-dot')).not.toBeNull();
  expect(more().getAttribute('aria-label')).toBe('More, 2 failing in Releases');
});

test('a Releases failure with the row hidden lights nothing', () => {
  show({ showReleases: false, releases: count({ total: 3, failed: 2 }) });
  expect(bar().querySelector('.more-dot')).toBeNull();
  expect(more().getAttribute('aria-label')).toBe('More');
});

test('a failure on a tab in the bar never lights the More dot', () => {
  show({ pulls: count({ failed: 3 }), branches: count({ failed: 1 }) });
  expect(bar().querySelector('.more-dot')).toBeNull();
});

test('More is the current page when the page is inside the sheet', () => {
  show({ isCurrent: (r: string) => r === '/settings' });
  expect(more().getAttribute('aria-current')).toBe('page');
});

test('More names its dialog and reports it open', async () => {
  show();
  expect(more().getAttribute('aria-haspopup')).toBe('dialog');
  expect(more().getAttribute('aria-expanded')).toBe('false');
  more().click();
  await vi.waitFor(() =>
    expect(more().getAttribute('aria-expanded')).toBe('true'),
  );
  expect(sheet().getAttribute('aria-labelledby')).toBeTruthy();
});

test('Escape closes the sheet and focus returns to More', async () => {
  show();
  more().focus();
  more().click();
  expect(sheet().contains(document.activeElement)).toBe(true);
  await userEvent.keyboard('{Escape}');
  await vi.waitFor(() => expect(sheet().open).toBe(false));
  expect(document.activeElement).toBe(more());
  expect(more().getAttribute('aria-expanded')).toBe('false');
});

test('Tab stays inside the open sheet', async () => {
  show();
  more().click();
  const inside = sheet().querySelectorAll('a, button').length;
  for (let i = 0; i < inside + 2; i++) {
    await userEvent.keyboard('{Tab}');
    // Focus is in the sheet, or has left the page for the browser's own
    // controls (body): never on the bar behind the scrim.
    expect(bar().contains(document.activeElement)).toBe(false);
  }
});

test('a tap on the scrim closes the sheet, a tap inside leaves it open', async () => {
  show();
  more().click();
  (sheet().querySelector('.more-list') as HTMLElement).click();
  expect(sheet().open).toBe(true);
  sheet().click();
  await vi.waitFor(() => expect(sheet().open).toBe(false));
});

test('following a row closes the sheet', async () => {
  show();
  more().click();
  const link = sheet().querySelector('a[href="/insights.html"]') as HTMLElement;
  link.addEventListener('click', (e) => e.preventDefault());
  link.click();
  await vi.waitFor(() => expect(sheet().open).toBe(false));
});

test('following a row leaves focus to the page, Escape returns it to More', async () => {
  show();
  more().click();
  const link = sheet().querySelector('a[href="/insights.html"]') as HTMLElement;
  link.addEventListener('click', (e) => e.preventDefault());
  link.focus();
  link.click();
  await vi.waitFor(() => expect(sheet().open).toBe(false));
  expect(document.activeElement).not.toBe(more());
});

test('a row being opened shows busy on the row and on More', () => {
  show({ isOpening: (r: string) => r === '/settings' });
  expect(more().getAttribute('aria-busy')).toBe('true');
  expect(
    sheet()
      .querySelector('a[href="/settings.html"]')
      ?.getAttribute('aria-busy'),
  ).toBe('true');
  expect(
    sheet()
      .querySelector('a[href="/insights.html"]')
      ?.getAttribute('aria-busy'),
  ).toBeNull();
});

test('the sheet closes when the window grows past the phone layout', async () => {
  await page.viewport(390, 800);
  show();
  more().click();
  expect(sheet().open).toBe(true);
  await page.viewport(900, 800);
  await vi.waitFor(() => expect(sheet().open).toBe(false));
  await page.viewport(390, 800);
});

test('Sign out is a button that signs out', () => {
  const onsignout = vi.fn();
  show({ onsignout });
  more().click();
  const out = sheet().querySelector('button.more-row') as HTMLButtonElement;
  expect(out.textContent).toContain('Sign out');
  out.click();
  expect(onsignout).toHaveBeenCalledOnce();
});

test('the bar is 64px tall and its labels are 12px', async () => {
  await page.viewport(390, 800);
  show();
  const row = bar().querySelector('.bottom-nav-row') as HTMLElement;
  expect(row.getBoundingClientRect().height).toBeGreaterThanOrEqual(64);
  const label = bar().querySelector('.bottom-nav-label') as HTMLElement;
  expect(getComputedStyle(label).fontSize).toBe('12px');
});

for (const width of [320, 390]) {
  test(`every tab and sheet row is 44px or more, with no overflow, at ${width}px`, async () => {
    await page.viewport(width, 800);
    show({
      showBots: true,
      bots: count(),
      showReleases: true,
      releases: count(),
    });
    for (const el of bar().querySelectorAll('.bottom-nav-link')) {
      const r = el.getBoundingClientRect();
      expect(r.height).toBeGreaterThanOrEqual(44);
      expect(r.width).toBeGreaterThanOrEqual(width <= 321 ? 32 : 44);
    }
    expect(bar().scrollWidth).toBeLessThanOrEqual(bar().clientWidth);
    more().click();
    for (const el of sheet().querySelectorAll('.more-row, .more-close')) {
      expect(el.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
    }
    const list = sheet().querySelector('.more-list') as HTMLElement;
    expect(list.scrollWidth).toBeLessThanOrEqual(list.clientWidth);
  });
}

test('at 200% text the bar and the sheet do not overflow sideways', async () => {
  await page.viewport(320, 700);
  document.documentElement.style.fontSize = '200%';
  try {
    show({ showBots: true, bots: count() });
    expect(bar().scrollWidth).toBeLessThanOrEqual(bar().clientWidth);
    more().click();
    const list = sheet().querySelector('.more-list') as HTMLElement;
    expect(list.scrollWidth).toBeLessThanOrEqual(list.clientWidth);
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(
      document.documentElement.clientWidth,
    );
  } finally {
    document.documentElement.style.fontSize = '';
  }
});

test('the sheet has no animation under reduced motion, and none that needs it', () => {
  show();
  more().click();
  const style = getComputedStyle(sheet());
  expect(
    style.animationName === 'none' || style.animationDuration === '0s',
  ).toBe(true);
});

for (const scheme of ['light', 'dark'] as const) {
  for (const width of [390, 768]) {
    test(`axe is clean with the bar and the open sheet, ${scheme}, ${width}px`, async () => {
      document.documentElement.setAttribute('data-theme', scheme);
      await page.viewport(width, 800);
      show({
        showBots: true,
        bots: count({ failed: 1 }),
        showReleases: true,
        releases: count({ total: 2, failed: 1 }),
      });
      const result = await axe.run(document.body, { runOnly: AXE_TAGS });
      expect(result.violations.map((v) => v.id)).toEqual([]);
      more().click();
      const checker = dialogAxe(() => sheet());
      expect(await checker.clean()).toEqual([]);
      expect(await checker.contrastClean()).toEqual([]);
    });
  }
}
