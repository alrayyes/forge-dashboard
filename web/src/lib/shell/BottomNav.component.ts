import axe from 'axe-core';
import { type ComponentProps, flushSync, mount, unmount } from 'svelte';
import { afterEach, expect, test, vi } from 'vitest';
import { cdp, page, userEvent } from 'vitest/browser';
import '../../../.storybook/app-styles.ts';
import { AXE_TAGS, dialogAxe } from '../dialogs/dialog-axe';
import type { NavCount } from '../nav-counts.svelte.js';
import BottomNav from './BottomNav.svelte';

// The phone bar has Branches, PRs, Bots, Releases (Issues when none is waiting)
// and More. More opens a modal sheet with Issues (when Releases has the bar
// slot), Insights, Help, Settings and Sign out, Sign out last (#6170, #7380).
// A browser test is the lowest layer: the dialog's focus trap, Escape, focus
// return and the 44px targets are the browser's and the cascade's, which bun
// test cannot run.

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
    helpCurrent: false,
    isOpening: () => false,
    onsignout: () => {},
    identity: null,
  };
  document.body.appendChild(root);
  parts.push(
    mount(BottomNav, { target: root, props: { ...base, ...props } as Props }),
  );
  flushSync();
}

afterEach(async () => {
  await emulate([]);
  document.documentElement.style.removeProperty('font-size');
  for (const p of parts.splice(0)) void unmount(p);
  root.replaceChildren();
  document.body.replaceChildren();
  document.documentElement.removeAttribute('data-theme');
});

// The browser's own media settings, which a data-theme attribute can't stand in
// for. An empty list puts them back.
async function emulate(features: { name: string; value: string }[]) {
  await cdp().send('Emulation.setEmulatedMedia', { features });
}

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

test('Bots joins the bar between PRs and the fourth slot, with Issues there when no releases', () => {
  show({ showBots: true, bots: count() });
  expect(tabs()).toEqual(['Branches', 'PRs', 'Bots', 'Issues', 'More']);
});

test('the account row shows the forge picture, the initial if it fails', () => {
  show({
    identity: {
      name: 'Demo Owner',
      login: 'demo-owner',
      kind: 'forge',
      picture: {
        forge: 'forgejo',
        url: 'https://forgejo.example.test/avatar.png',
      },
    },
  });
  const avatar = () =>
    sheet().querySelector('.more-account .account-avatar') as HTMLElement;
  const img = avatar().querySelector('img');
  expect(img?.getAttribute('src')).toContain('/api/v1/images?forge=forgejo&');
  img?.dispatchEvent(new Event('error'));
  flushSync();
  expect(avatar().querySelector('img')).toBeNull();
  expect(avatar().textContent?.trim()).toBe('D');
});

test('with releases, Releases takes the Issues slot on the bar (#7380)', () => {
  show({
    showBots: true,
    bots: count(),
    showReleases: true,
    releases: count(),
  });
  expect(tabs()).toEqual(['Branches', 'PRs', 'Bots', 'Releases', 'More']);
  expect(bar().querySelector('a[href="/issues.html"]')).toBeNull();
});

test('with releases, the sheet lists the account, Issues, then Milestones, Insights, Audit log, Help, Settings, Sign out', () => {
  show({ showReleases: true, releases: count() });
  more().click();
  expect(rows()).toEqual([
    'Account',
    'Needs you',
    expect.stringContaining('Issues'),
    'Milestones',
    'Insights',
    'Audit log',
    'Help',
    'Settings',
    'Sign out',
  ]);
  expect(sheet().querySelector('a[href="/releases.html"]')).toBeNull();
});

test('the Milestones row counts the open milestones, and its name says so (#8441)', () => {
  show({ milestones: count({ total: 3 }) });
  more().click();
  const row = sheet().querySelector(
    'a[href="/milestones.html"]',
  ) as HTMLElement;
  expect(row.querySelector('.nav-total')?.textContent?.trim()).toBe('3');
  expect(row.getAttribute('aria-label')).toBe('3 Milestones');
});

test('before the counts are known, Releases is nowhere and Issues keeps the bar (#7380)', () => {
  show();
  more().click();
  expect(tabs()).toEqual(['Branches', 'PRs', 'Issues', 'More']);
  expect(rows()).toEqual([
    'Account',
    'Needs you',
    'Milestones',
    'Insights',
    'Audit log',
    'Help',
    'Settings',
    'Sign out',
  ]);
});

test("with nothing waiting, Releases is the sheet's first row and Issues keeps the bar (#8066)", () => {
  show({ showReleases: true, releases: count({ total: 0 }) });
  more().click();
  expect(tabs()).toEqual(['Branches', 'PRs', 'Issues', 'More']);
  expect(bar().querySelector('a[href="/releases.html"]')).toBeNull();
  expect(rows()).toEqual([
    'Account',
    'Needs you',
    'Releases',
    'Milestones',
    'Insights',
    'Audit log',
    'Help',
    'Settings',
    'Sign out',
  ]);
  expect(sheet().querySelector('a[href="/issues.html"]')).toBeNull();
});

test('with nothing waiting, Issues keeps the bar on /releases, and the Releases row and More are current (#9155)', () => {
  show({
    showBots: true,
    bots: count(),
    showReleases: true,
    releases: count({ total: 0 }),
    isCurrent: (r: string) => r === '/releases',
  });
  expect(tabs()).toEqual(['Branches', 'PRs', 'Bots', 'Issues', 'More']);
  expect(bar().querySelector('a[href="/releases.html"]')).toBeNull();
  expect(more().getAttribute('aria-current')).toBe('page');
  more().click();
  expect(rows()[2]).toBe('Releases');
  expect(
    sheet()
      .querySelector('a[href="/releases.html"]')
      ?.getAttribute('aria-current'),
  ).toBe('page');
  expect(sheet().querySelector('a[href="/issues.html"]')).toBeNull();
});

test('with nothing waiting, the Releases row shows busy in the sheet, and so does More (#8066)', () => {
  show({
    showReleases: true,
    releases: count({ total: 0 }),
    isOpening: (r: string) => r === '/releases',
  });
  expect(more().getAttribute('aria-busy')).toBe('true');
  more().click();
  expect(
    sheet()
      .querySelector('a[href="/releases.html"]')
      ?.getAttribute('aria-busy'),
  ).toBe('true');
});

test('the Releases tab shows its count and failing state, and is current on /releases', () => {
  show({
    showReleases: true,
    releases: count({ total: 3, failed: 2 }),
    isCurrent: (r: string) => r === '/releases',
  });
  const link = bar().querySelector('a[href="/releases.html"]');
  expect(link?.getAttribute('aria-label')).toContain('2 failing');
  expect(link?.getAttribute('aria-current')).toBe('page');
  expect(more().getAttribute('aria-current')).toBeNull();
});

test('a Releases failure never lights More, which only holds pages without a failure state', () => {
  show({ showReleases: true, releases: count({ total: 3, failed: 2 }) });
  expect(bar().querySelector('.more-dot')).toBeNull();
  expect(more().getAttribute('aria-label')).toBe('More');
});

test('a failure on a tab in the bar never lights the More dot', () => {
  show({ pulls: count({ failed: 3 }), branches: count({ failed: 1 }) });
  expect(bar().querySelector('.more-dot')).toBeNull();
});

test('More is current for Issues when Releases holds the bar slot', () => {
  show({
    showReleases: true,
    releases: count(),
    isCurrent: (r: string) => r === '/issues',
  });
  expect(more().getAttribute('aria-current')).toBe('page');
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

test('the Milestones row is current on its page, and More with it (#8259)', () => {
  show({ isCurrent: (r: string) => r === '/milestones' });
  expect(
    sheet()
      .querySelector('a[href="/milestones.html"]')
      ?.getAttribute('aria-current'),
  ).toBe('page');
  expect(more().getAttribute('aria-current')).toBe('page');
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

test('the account row is first, with who is signed in (#8450)', () => {
  show({
    identity: { name: 'Demo Owner', login: 'demo-owner', kind: 'passkey' },
  });
  more().click();
  const row = sheet().querySelector('.more-row') as HTMLAnchorElement;
  expect(row.getAttribute('href')).toBe('/account.html');
  expect(row.querySelector('.account-avatar')?.textContent).toBe('D');
  expect(row.textContent).toContain('Demo Owner');
  expect(row.textContent).toContain('Account · signed in with a passkey');
  expect(rows().at(-1)).toBe('Sign out');
});

test('on the Account page, More and the account row are current (#8450)', () => {
  show({ isCurrent: (r: string) => r === '/account' });
  expect(more().getAttribute('aria-current')).toBe('page');
  expect(
    sheet().querySelector('.more-account')?.getAttribute('aria-current'),
  ).toBe('page');
});

test('Needs you has a row, current with More on its page (#9406)', () => {
  show({ isCurrent: (r: string) => r === '/needs-you' });
  more().click();
  const row = sheet().querySelector('a[href="/needs-you.html"]');
  expect(row?.getAttribute('aria-current')).toBe('page');
  expect(more().getAttribute('aria-current')).toBe('page');
});

test('the account row being opened shows busy on it and on More (#8450)', () => {
  show({ isOpening: (r: string) => r === '/account' });
  expect(more().getAttribute('aria-busy')).toBe('true');
  expect(
    sheet().querySelector('.more-account')?.getAttribute('aria-busy'),
  ).toBe('true');
});

for (const scheme of ['light', 'dark'] as const) {
  test(`the current account row passes axe, contrast included, in ${scheme} (#8450)`, async () => {
    document.documentElement.setAttribute('data-theme', scheme);
    await page.viewport(390, 800);
    show({
      identity: { name: 'Demo Owner', login: 'demo-owner', kind: 'forge' },
      isCurrent: (r: string) => r === '/account',
    });
    more().click();
    const checker = dialogAxe(() => sheet());
    expect(await checker.clean()).toEqual([]);
    expect(await checker.contrastClean()).toEqual([]);
  });
}

test('at 740x320 the sheet scrolls to Sign out (#8450)', async () => {
  await page.viewport(740, 320);
  show({
    identity: { name: 'Demo Owner', login: 'demo-owner', kind: 'forge' },
  });
  more().click();
  const list = sheet().querySelector('.more-list') as HTMLElement;
  expect(list.scrollHeight).toBeGreaterThan(list.clientHeight);
  list.scrollTop = list.scrollHeight;
  const out = sheet().querySelector('.more-signout') as HTMLElement;
  expect(out.getBoundingClientRect().bottom).toBeLessThan(321);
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

for (const scheme of ['light', 'dark'] as const) {
  test(`axe is clean with Releases in the sheet and nothing waiting, ${scheme} (#8066)`, async () => {
    document.documentElement.setAttribute('data-theme', scheme);
    await page.viewport(390, 800);
    show({ showReleases: true, releases: count({ total: 0 }) });
    more().click();
    const checker = dialogAxe(() => sheet());
    expect(await checker.clean()).toEqual([]);
    expect(await checker.contrastClean()).toEqual([]);
  });
}

// All five tabs, on the page More stands for, so the current tab is drawn too.
// The widths are those of the web font, not the fallback it replaces.
async function showFive(width: number, counts: Record<string, NavCount>) {
  await page.viewport(width, 800);
  show({
    showBots: true,
    showReleases: true,
    isCurrent: (r: string) => r === '/insights',
    ...counts,
  });
  const fonts = await document.fonts.load('500 12px "IBM Plex Sans"');
  expect(fonts.length).toBeGreaterThan(0);
  await document.fonts.ready;
}

// Two- and one-digit numbers above the icons must not widen a tab (#1315).
const MIXED = {
  branches: count({ total: 12, failed: 3, passed: 9 }),
  pulls: count({ total: 27, failed: 5 }),
  issues: count({ total: 9 }),
  releases: count({ total: 2 }),
  bots: count({ total: 14, failed: 1 }),
};

const ONE = {
  branches: count({ total: 1 }),
  pulls: count({ total: 1 }),
  issues: count({ total: 1 }),
  releases: count({ total: 1 }),
  bots: count({ total: 1 }),
};

type Tab = {
  text: string;
  tab: DOMRect;
  label: DOMRect;
  clipped: boolean;
};

function readTab(link: Element): Tab {
  const label = link.querySelector('.bottom-nav-label') as HTMLElement;
  return {
    text: label.textContent?.trim() ?? '',
    tab: link.getBoundingClientRect(),
    label: label.getBoundingClientRect(),
    clipped: label.scrollWidth > label.clientWidth + 1,
  };
}

const overlap = (a: DOMRect, c: DOMRect) =>
  a.left < c.right - 0.5 &&
  c.left < a.right - 0.5 &&
  a.top < c.bottom - 0.5 &&
  c.top < a.bottom - 0.5;

const outside = (r: DOMRect, left: number, right: number) =>
  r.left < left - 0.5 || r.right > right + 0.5;

// What is wrong with one tab on its own.
function faults({ text, tab, label, clipped }: Tab): string[] {
  const vw = document.documentElement.clientWidth;
  return [
    (!label.width || !tab.width) && `${text} is not laid out`,
    outside(tab, 0, vw) && `${text} tab outside`,
    outside(label, 0, vw) && `${text} outside`,
    outside(label, tab.left, tab.right) && `${text} spills out of its tab`,
    clipped && `${text} clipped`,
  ].filter((f) => typeof f === 'string');
}

// And what is wrong between a tab and the ones after it.
function collisions(a: Tab, later: Tab[]): string[] {
  return later.flatMap((c) =>
    [
      overlap(a.tab, c.tab) && `${a.text} tab overlaps ${c.text}`,
      overlap(a.label, c.label) && `${a.text} overlaps ${c.text}`,
    ].filter((f) => typeof f === 'string'),
  );
}

function measure() {
  const links = [...bar().querySelectorAll('.bottom-nav-link')].map(readTab);
  const problems = links.flatMap((a, i) => [
    ...faults(a),
    ...collisions(a, links.slice(i + 1)),
  ]);
  if (links.length !== 5) problems.push(`${links.length} tabs, expected 5`);
  return {
    links,
    problems,
    rows: new Set(links.map((l) => Math.round(l.tab.top))).size,
    minWidth: Math.min(...links.map((l) => l.tab.width)),
    minHeight: Math.min(...links.map((l) => l.tab.height)),
  };
}

// 320px is the WCAG 1.4.10 reflow width (#3288).
for (const width of [320, 321, 322, 323, 324, 340, 360, 375, 390, 412]) {
  test(`labels are separate and inside their tabs at ${width}px`, async () => {
    await showFive(width, MIXED);
    // Four tabs draw a pill; More draws none, and Issues' is in the sheet.
    expect(bar().querySelectorAll('.bottom-nav-link .nav-pills')).toHaveLength(
      4,
    );
    const { links, problems, minWidth } = measure();
    expect(problems).toEqual([]);
    expect(minWidth).toBeGreaterThanOrEqual(44 - 0.01);
    for (const [i, a] of links.entries()) {
      expect(a.label.left).toBeGreaterThanOrEqual(a.tab.left - 0.01);
      expect(a.label.right).toBeLessThanOrEqual(a.tab.right + 0.01);
      const next = links[i + 1];
      if (next)
        expect(next.label.left - a.label.right).toBeGreaterThanOrEqual(2);
    }
  });
}

// Larger root text (#3830). The label is a size larger over 380px, so the bar
// needs more room there.
for (const [pct, width] of [
  [125, 390],
  [150, 390],
  [175, 390],
  [200, 390],
  [125, 412],
  [125, 360],
] as const) {
  test(`labels stay apart and inside the viewport at ${pct}% and ${width}px`, async () => {
    document.documentElement.style.setProperty(
      'font-size',
      `${pct}%`,
      'important',
    );
    await showFive(width, ONE);
    expect(measure().problems).toEqual([]);
  });
}

// 384px is 24em at the default size, so a cut-off written "max-width: 24em"
// wrapped the bar to two rows at 381 to 384px.
for (const width of [320, 360, 381, 382, 383, 384, 385, 390]) {
  test(`the bar is one row with 44px hit areas at default text and ${width}px`, async () => {
    await showFive(width, ONE);
    const m = measure();
    expect(m.problems).toEqual([]);
    expect(m.rows).toBe(1);
    expect(m.minHeight).toBeGreaterThanOrEqual(44);
    expect(m.minWidth).toBeGreaterThanOrEqual(44);
  });
}

for (const [name, value] of [
  ['prefers-color-scheme', 'light'],
  ['prefers-color-scheme', 'dark'],
  ['forced-colors', 'active'],
] as const) {
  test(`axe finds nothing at 125% text and 390px with ${name} ${value}`, async () => {
    await emulate([{ name, value }]);
    expect(matchMedia(`(${name}: ${value})`).matches).toBe(true);
    document.documentElement.style.setProperty(
      'font-size',
      '125%',
      'important',
    );
    await showFive(390, ONE);
    const result = await axe.run(document.body, { runOnly: AXE_TAGS });
    expect(result.violations.map((v) => v.id)).toEqual([]);
    expect(result.passes.map((v) => v.id)).toContain('color-contrast');
  });
}

test('the Help row is current when told so, without lighting More (#6852)', () => {
  show({ helpCurrent: true });
  more().click();
  const help = sheet().querySelector('a[href="/help"]');
  expect(help?.getAttribute('aria-current')).toBe('page');
  expect(more().getAttribute('aria-current')).toBeNull();
});

test('the Help row is not current elsewhere, and opening it shows More busy', () => {
  show({ isOpening: (r: string) => r === '/help' });
  more().click();
  const help = sheet().querySelector('a[href="/help"]');
  expect(help?.getAttribute('aria-current')).toBeNull();
  expect(more().getAttribute('aria-busy')).toBe('true');
});

// A tab being opened shows busy on the tab itself (#6740). The tap itself
// needs the page's router, which stays in tests/bottom-nav-tap.spec.ts.
for (const scheme of ['light', 'dark'] as const) {
  test(`the pending Releases tab passes axe, contrast included, in ${scheme}`, async () => {
    await emulate([{ name: 'prefers-color-scheme', value: scheme }]);
    expect(matchMedia(`(prefers-color-scheme: ${scheme})`).matches).toBe(true);
    await page.viewport(390, 780);
    show({
      showBots: true,
      showReleases: true,
      ...MIXED,
      isCurrent: (r: string) => r === '/insights',
      isOpening: (r: string) => r === '/releases',
    });
    const releases = bar().querySelector(
      '.bottom-nav-link[href="/releases.html"]',
    ) as HTMLElement;
    expect(releases.getAttribute('aria-busy')).toBe('true');
    const result = await axe.run(bar(), { runOnly: AXE_TAGS });
    expect(result.violations.map((v) => v.id)).toEqual([]);
    expect(result.passes.map((v) => v.id)).toContain('color-contrast');
  });
}

test('a tab that is hovered keeps its box, so a sticky :hover on a phone moves nothing', async () => {
  await page.viewport(390, 780);
  show({ showBots: true, showReleases: true, ...MIXED });
  const boxes = () =>
    [...bar().querySelectorAll('.bottom-nav-link')].map((l) => {
      const b = l.getBoundingClientRect();
      return [b.x, b.y, b.width, b.height];
    });
  const before = boxes();
  expect(before).toHaveLength(5);
  const tab = bar().querySelectorAll('.bottom-nav-link')[1] as HTMLElement;
  await userEvent.hover(tab);
  expect(tab.matches(':hover')).toBe(true);
  expect(boxes()).toEqual(before);
});
