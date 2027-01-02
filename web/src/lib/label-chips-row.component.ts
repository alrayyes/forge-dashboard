import axe from 'axe-core';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { cdp, page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import { dashboardBody } from '../../../tests/dashboard-body-helper';
import generated from '../../../tests/generated/forge-capabilities.json';
import Bots from '../routes/(app)/bots/+page.svelte';
import Issues from '../routes/(app)/issues/+page.svelte';
import PullRequests from '../routes/(app)/pull-requests/+page.svelte';
import { resetForgeCapabilities } from './data/forges';
import { teachShippedForges } from './data/forges-fixture';

// https://github.com/alrayyes/forge-dashboard/issues/5890
//
// Every label is the outlined chip with the forge's colour as a dot. Two show
// on the row and a counted "+N" opens the rest. The real Pull requests, Bots
// and Issues pages are mounted over a stand-in answer from /api/v1/dashboard,
// with the app's styles. Moved whole from tests/label-chips-row.spec.ts
// (#5931): the pages only read the dashboard.

const table = generated as { forges: Record<string, object> };
const NOW = new Date().toISOString();
const COLORS = ['d73a4a', '0075ca', 'fbca04', '0b0f14', 'ffffff'];

function labels(count: number) {
  return Array.from({ length: count }, (_, i) => ({
    name: i === 0 ? 'kind/bug' : `label-${i}`,
    color: COLORS[i % COLORS.length],
  }));
}

const pr = (number: number, count: number, author = 'alice') => ({
  forge: 'github',
  repo: 'alrayyes/forge-dashboard',
  number,
  title: `Pull request ${number}`,
  url: `https://example.com/pull/${number}`,
  author,
  draft: false,
  ci: 'success',
  labels: labels(count),
  createdAt: NOW,
  updatedAt: NOW,
  mergeStatus: 'mergeable',
  behind: false,
  kind: author.includes('[bot]') ? 'dependency' : 'regular',
});
const issue = (number: number, count: number) => ({
  forge: 'github',
  repo: 'alrayyes/forge-dashboard',
  number,
  title: `Issue ${number}`,
  url: `https://example.com/issues/${number}`,
  author: 'alice',
  labels: labels(count),
  createdAt: NOW,
  updatedAt: NOW,
});

function dashboard(pullRequests: object[], issues: object[] = []) {
  return dashboardBody({
    generatedAt: NOW,
    forges: [
      {
        forge: 'github',
        reachable: true,
        repoCount: 1,
        capabilities: { ...table.forges.github },
      },
    ],
    repos: [],
    pullRequests,
    issues,
    readIntervalSeconds: 60,
  });
}

const PAGES = [
  {
    name: 'Pull requests',
    view: PullRequests,
    rows: '#pr-rows',
    body: (counts: number[]) => dashboard(counts.map((c, i) => pr(i + 1, c))),
  },
  {
    name: 'Bots',
    view: Bots,
    rows: '#pr-rows',
    body: (counts: number[]) =>
      dashboard(counts.map((c, i) => pr(i + 1, c, 'dependabot[bot]'))),
  },
  {
    name: 'Issues',
    view: Issues,
    rows: '#issue-rows',
    body: (counts: number[]) =>
      dashboard(
        [],
        counts.map((c, i) => issue(i + 1, c)),
      ),
  },
];
type Page = (typeof PAGES)[number];

const realFetch = window.fetch;
let unstubbed: string[] = [];
let answer: unknown = {};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

const bodies: Record<string, () => unknown> = {
  '/api/v1/dashboard': () => answer,
  '/api/v1/status': () => ({ phase: 'ready', version: 'dev' }),
  '/api/v1/settings/filter-state': () => ({}),
  '/api/v1/packages': () => ({ packages: [], registryReleases: [] }),
  '/api/v1/pull-requests/details': () => ({}),
  '/api/v1/issues/details': () => ({}),
};

function clearState() {
  for (const cookie of document.cookie.split(';')) {
    const name = cookie.split('=')[0].trim();
    // biome-ignore lint/suspicious/noDocumentCookie: clearing test state
    if (name) document.cookie = `${name}=; max-age=0; path=/`;
  }
  localStorage.clear();
  sessionStorage.clear();
}

const media = (name: 'prefers-color-scheme' | 'forced-colors', value: string) =>
  cdp().send('Emulation.setEmulatedMedia', {
    features: [{ name, value }],
  });

beforeEach(() => {
  clearState();
  teachShippedForges();
  // The live stream never connects: the page draws what the read answered.
  vi.stubGlobal(
    'EventSource',
    class {
      addEventListener() {}
      removeEventListener() {}
      close() {}
    },
  );
  window.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
    const path = new URL(String(input), window.location.origin).pathname;
    const body = bodies[path];
    if (body !== undefined) return Promise.resolve(json(body()));
    unstubbed.push(`${init?.method ?? 'GET'} ${path}`);
    return Promise.resolve(json({ error: 'not stubbed' }, 404));
  }) as typeof fetch;
});

afterEach(async () => {
  window.fetch = realFetch;
  vi.unstubAllGlobals();
  await cdp().send('Emulation.setEmulatedMedia', { features: [] });
  clearState();
  resetForgeCapabilities();
  expect(unstubbed, 'requests with no stubbed answer').toEqual([]);
  unstubbed = [];
});

const all = (selector: string, within: ParentNode = document) => [
  ...within.querySelectorAll<HTMLElement>(selector),
];
const rowEls = (p: Page) => all(`${p.rows} > .row`);
const chipsIn = (within: ParentNode) => all('.label-chip', within);
const popover = () => document.querySelector<HTMLElement>('.label-popover');
const moreIn = (row: HTMLElement) =>
  row.querySelector('.label-more') as HTMLButtonElement;
const press = (el: Element) => page.elementLocator(el).click();

async function open(p: Page, counts: number[], width: number) {
  await page.viewport(width, 900);
  answer = p.body(counts);
  await render(p.view);
  await expect
    .poll(() => rowEls(p).length, { timeout: 5000 })
    .toBe(counts.length);
  await document.fonts.ready;
}

async function expectAxeClean() {
  const results = await axe.run(document.body, {
    runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'],
  });
  expect(results.violations.map((v) => v.id)).toEqual([]);
}

describe.each(PAGES)('$name labels', (p) => {
  describe.each([1280, 390])('at %ipx', (width) => {
    test('nine labels make no taller a row than two, and none make it no taller', async () => {
      await open(p, [0, 2, 9], width);
      const rows = rowEls(p);
      const [none, two, nine] = rows.map((el) =>
        Math.round(el.getBoundingClientRect().height),
      );
      // A row with labels has its meta line whether it shows two or nine, so the
      // count never adds a line (a sub-pixel apart at most). With none, the
      // line is not there at all, so that row is never the taller one.
      expect(Math.abs(two - nine)).toBeLessThanOrEqual(1);
      expect(none).toBeLessThanOrEqual(two);
      expect(chipsIn(rows[0])).toHaveLength(0);
      expect(chipsIn(rows[1])).toHaveLength(2);
      expect(all('.label-more', rows[1])).toHaveLength(0);
      expect(chipsIn(rows[2])).toHaveLength(2);
      const more = page
        .elementLocator(rows[2])
        .getByRole('button', { name: '7 more labels' });
      await expect.element(more).toBeVisible();
      expect(more.element().textContent?.trim()).toBe('+7');
    });

    test('the dot carries the colour, the ink is the same, nothing is red-filled', async () => {
      await open(p, [2], width);
      const chips = chipsIn(rowEls(p)[0]);
      const look = (el: HTMLElement) => ({
        dot: getComputedStyle(el, '::before').backgroundColor,
        dotSize: getComputedStyle(el, '::before').width,
        bg: getComputedStyle(el).backgroundColor,
        ink: getComputedStyle(el).color,
      });
      const [a, b] = chips.map(look);
      expect(a.dot).toBe('rgb(215, 58, 74)');
      expect(b.dot).toBe('rgb(0, 117, 202)');
      expect(a.dotSize).toBe('8px');
      expect(a.bg).toBe('rgba(0, 0, 0, 0)');
      expect(a.ink).toBe(b.ink);
      // The scope is muted, the name is the whole label.
      expect(chips[0].querySelector('.label-scope')?.textContent?.trim()).toBe(
        'kind/',
      );
      await expect.element(chips[0]).toBeVisible();
      expect(chips[0].tagName).toBe('SPAN');
      expect(
        page.getByRole('button', { name: /kind\/bug/ }).elements(),
      ).toEqual([]);
    });

    test('+N opens every label, Escape closes it and returns focus', async () => {
      await open(p, [9], width);
      const more = moreIn(rowEls(p)[0]);
      expect(more.getAttribute('aria-label')).toBe('7 more labels');
      expect(more.getAttribute('aria-expanded')).toBe('false');
      await userEvent.hover(more);
      expect(popover()).toBeNull();
      await press(more);
      await expect.poll(popover).not.toBeNull();
      expect(more.getAttribute('aria-expanded')).toBe('true');
      const pop = popover() as HTMLElement;
      expect(chipsIn(pop)).toHaveLength(9);
      expect(page.elementLocator(pop).getByRole('button').elements()).toEqual(
        [],
      );
      await expect.element(pop).toBeVisible();
      const box = pop.getBoundingClientRect();
      expect(box.right).toBeLessThanOrEqual(width);
      expect(box.left).toBeGreaterThanOrEqual(0);
      await expectAxeClean();
      // Dark has its own tokens, so the open popover is checked there too.
      await media('prefers-color-scheme', 'dark');
      await expectAxeClean();
      await media('prefers-color-scheme', 'light');
      await userEvent.keyboard('{Escape}');
      await expect.poll(popover).toBeNull();
      expect(document.activeElement).toBe(more);
      // Keyboard opens it too, and a press outside closes it.
      await userEvent.keyboard('{Enter}');
      await expect.poll(popover).not.toBeNull();
      await expect.element(popover() as HTMLElement).toBeVisible();
      await userEvent.click(document.body, { position: { x: 2, y: 2 } });
      await expect.poll(popover).toBeNull();
    });

    test('a label in the popover is plain text: clicking it changes nothing', async () => {
      await open(p, [9, 0], width);
      await press(moreIn(rowEls(p)[0]));
      await expect.poll(popover).not.toBeNull();
      const chip = chipsIn(popover() as HTMLElement).find((el) =>
        el.textContent?.includes('label-8'),
      ) as HTMLElement;
      expect(getComputedStyle(chip).cursor).toBe('auto');
      await press(chip);
      expect(rowEls(p)).toHaveLength(2);
      expect(chip.classList.contains('active')).toBe(false);
    });

    test('no horizontal overflow, and the dot keeps its colour in forced colours', async () => {
      await open(p, [0, 2, 9], width);
      await media('forced-colors', 'active');
      expect(matchMedia('(forced-colors: active)').matches).toBe(true);
      const root = document.documentElement;
      expect(root.scrollWidth - root.clientWidth).toBeLessThanOrEqual(0);
      const rows = rowEls(p);
      // The list clips what runs out of it, so the page's width alone would not
      // show a chip cut off: each one has to end inside its row.
      for (const row of rows) {
        const { left, right } = row.getBoundingClientRect();
        for (const el of all('.label-chip, .label-more', row)) {
          const box = el.getBoundingClientRect();
          expect(box.left).toBeGreaterThanOrEqual(left);
          expect(box.right).toBeLessThanOrEqual(Math.min(right, width));
        }
      }
      const dot = chipsIn(rows[1])[0];
      // Only the +N chip has the dashed edge; label chips stay solid.
      expect(getComputedStyle(moreIn(rows[2])).borderTopStyle).toBe('dashed');
      expect(getComputedStyle(dot).borderTopStyle).toBe('solid');
      const bg = getComputedStyle(dot, '::before').backgroundColor;
      // The label's own colour, not Canvas or the text colour.
      expect(bg).toMatch(/^rgb\(\d+, \d+, \d+\)$/);
      expect(bg).not.toBe(getComputedStyle(dot).borderTopColor);
      expect(getComputedStyle(dot, '::before').forcedColorAdjust).toBe('none');
    });

    test.each(['light', 'dark'])('axe is clean, %s', async (scheme) => {
      await media('prefers-color-scheme', scheme);
      await open(p, [0, 2, 9], width);
      expect(matchMedia('(prefers-color-scheme: dark)').matches).toBe(
        scheme === 'dark',
      );
      await expectAxeClean();
    });
  });
});
