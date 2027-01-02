import { afterEach, expect, test } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { cleanup, render } from 'vitest-browser-svelte';
import {
  registerForgeCapabilities,
  resetForgeCapabilities,
} from './data/forges';
import { teachShippedForges } from './data/forges-fixture';
import { dialogAxe } from './dialogs/dialog-axe';
import LiveDetails from './LiveDetails.svelte';

// The Live status gauges hover, focus and tap like the Insights rate limit
// rows (#8258, #7422). The pointer and keyboard logic is pinned on Insights;
// these prove the dialog wires the same parts up.

const NOW = Date.parse('2026-01-01T12:00:00Z');
const AHEAD = '2026-01-01T13:30:00Z';

const limit = (name: string, remaining: number, limitOf = 5000) => ({
  name,
  limit: limitOf,
  remaining,
  resetsAt: AHEAD,
});

const forges = [
  {
    forge: 'github',
    rateLimits: [limit('graphql', 4000), limit('rest', 1000)],
  },
  { forge: 'forgejo', rateLimits: [limit('rest', 0, 100)] },
] as never;

const quiet = [
  { forge: 'selfhost', reachable: true },
  { forge: 'github', reachable: true },
] as never;

const all = (selector: string) => [
  ...document.querySelectorAll<HTMLElement>(selector),
];
const rows = () => all('dialog [data-chart-row]');
const shown = () =>
  all('dialog [data-chart-label]')
    .filter((label) => getComputedStyle(label).display !== 'none')
    .map((label) => label.textContent?.trim());
const barOpacity = (row: HTMLElement) =>
  getComputedStyle(row.querySelector('[data-chart-bar]') as HTMLElement)
    .opacity;
// A forge's section is named by its heading.
const row = (forge: string, kind: string) =>
  all('dialog .live-details-forge')
    .find((section) =>
      document
        .getElementById(section.getAttribute('aria-labelledby') ?? '')
        ?.textContent?.toLowerCase()
        .includes(forge),
    )
    ?.querySelector<HTMLElement>(
      `[data-rate-limit-kind="${kind}"]`,
    ) as HTMLElement;

const checks = dialogAxe(
  () => document.querySelector('dialog') as HTMLDialogElement,
);

async function openDetails(width = 1280) {
  await page.viewport(width, 900);
  const screen = await render(LiveDetails, { forges, now: NOW });
  screen.component.open(null);
  await expect.poll(() => rows().length).toBe(3);
  // A pointer left over a row by the last test would outrank the keyboard.
  await userEvent.hover(document.querySelector('dialog h2') as Element);
}

afterEach(() => {
  resetForgeCapabilities();
  checks.reset();
  cleanup();
});

test('a gauge in the dialog is a row of a named chart, like Insights', async () => {
  await openDetails();
  expect(rows()).toHaveLength(3);
  expect(row('github', 'REST').getAttribute('role')).toBe('group');
  expect(row('github', 'REST').getAttribute('aria-label')).toBe(
    'github REST: 1,000 of 5,000 left, 20% left',
  );
  // One chart, one tab stop, for each forge's gauges.
  const charts = all('dialog [data-chart]');
  expect(charts).toHaveLength(2);
  for (const chart of charts) {
    expect(chart.getAttribute('role')).toBe('group');
    expect(chart.getAttribute('aria-label')).toMatch(/rate limits$/);
    expect(
      [...chart.querySelectorAll<HTMLElement>('[data-chart-row]')].filter(
        (r) => r.tabIndex === 0,
      ),
    ).toHaveLength(1);
  }
});

test('pointing at a gauge shows what is left and fades only the other bars', async () => {
  await openDetails();
  expect(shown()).toEqual([]);

  await userEvent.hover(row('github', 'REST'));
  await expect.poll(shown).toEqual(['20% left']);
  await expect.poll(() => barOpacity(row('github', 'GraphQL'))).toBe('0.4');
  expect(barOpacity(row('github', 'REST'))).toBe('1');
  // Each forge's gauges are their own chart: the other forge keeps its bar.
  expect(barOpacity(row('forgejo', 'REST'))).toBe('1');
  for (const text of row('github', 'GraphQL').querySelectorAll('span'))
    expect(getComputedStyle(text).opacity).toBe('1');

  await userEvent.unhover(row('github', 'REST'));
  await expect.poll(shown).toEqual([]);
  await expect.poll(() => barOpacity(row('github', 'GraphQL'))).toBe('1');
});

test('the keyboard reaches a gauge, moves with arrows and clears with Escape', async () => {
  await openDetails();
  row('github', 'GraphQL').focus();
  await expect.poll(shown).toEqual(['80% left']);
  await userEvent.keyboard('{ArrowDown}');
  expect(document.activeElement).toBe(row('github', 'REST'));
  await expect.poll(shown).toEqual(['20% left']);
  await userEvent.keyboard('{Escape}');
  await expect.poll(shown).toEqual([]);
});

test('a tap on a gauge shows its label and a tap elsewhere clears it', async () => {
  await openDetails(390);
  const tap = (target: Element) => {
    for (const type of ['pointerover', 'pointerdown', 'pointerup'])
      target.dispatchEvent(
        new PointerEvent(type, { bubbles: true, pointerType: 'touch' }),
      );
    target.dispatchEvent(
      new PointerEvent('pointerleave', { pointerType: 'touch' }),
    );
  };
  tap(row('github', 'GraphQL'));
  await expect.poll(shown).toEqual(['80% left']);
  tap(document.querySelector('dialog h2') as Element);
  await expect.poll(shown).toEqual([]);
});

test.each([
  [390, 'light'],
  [390, 'dark'],
  [768, 'light'],
  [768, 'dark'],
  [1280, 'light'],
  [1280, 'dark'],
])(
  'a shown gauge label stays in its row and is clean in axe at %ipx in %s',
  async (width, theme) => {
    document.documentElement.dataset.theme = theme;
    try {
      await openDetails(width);
      for (const [forge, kind] of [
        ['github', 'GraphQL'],
        ['github', 'REST'],
        ['forgejo', 'REST'],
      ]) {
        const gauge = row(forge, kind);
        gauge.focus();
        await expect.poll(() => shown().length).toBe(1);
        const outer = gauge.getBoundingClientRect();
        const label = gauge
          .querySelector('[data-chart-label]')
          ?.getBoundingClientRect() as DOMRect;
        expect(label.left).toBeGreaterThanOrEqual(outer.left);
        expect(label.right).toBeLessThanOrEqual(outer.right);
        expect(label.top).toBeGreaterThanOrEqual(outer.top);
        expect(label.bottom).toBeLessThanOrEqual(outer.bottom);
      }
      expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(
        window.innerWidth,
      );
      expect(await checks.clean()).toEqual([]);
      expect(await checks.contrastClean()).toEqual([]);
    } finally {
      delete document.documentElement.dataset.theme;
    }
  },
);

test('a forge with no limit reads "No limit." with no bar; one that sent none reads "Not reported." (#8365)', async () => {
  registerForgeCapabilities([
    { forge: 'selfhost', capabilities: { rateLimitKind: 'unlimited' } },
    { forge: 'github', capabilities: { rateLimitKind: 'limited' } },
  ]);
  const screen = await render(LiveDetails, { forges: quiet, now: NOW });
  screen.component.open(null);
  await expect.poll(() => all('dialog .rate-limit-note').length).toBe(2);
  const section = (forge: string) =>
    all('dialog .live-details-forge').find((s) =>
      document
        .getElementById(s.getAttribute('aria-labelledby') ?? '')
        ?.textContent?.toLowerCase()
        .includes(forge),
    ) as HTMLElement;
  const free = section('selfhost');
  expect(free.querySelector('.rate-limit-note')?.textContent).toBe('No limit.');
  expect(free.querySelector('.rate-limit-bar')).toBeNull();
  expect(
    free
      .querySelector('[data-rate-limit-kind], .rate-limit-budget')
      ?.getAttribute('aria-label'),
  ).toBe('selfhost API budget: no limit');
  expect(section('github').querySelector('.rate-limit-note')?.textContent).toBe(
    'Not reported.',
  );
});

test("each forge's heading leads with its mark (#8510)", async () => {
  teachShippedForges();
  await openDetails();
  const headings = all('dialog .live-details-forge h3');
  expect(headings.map((h) => h.textContent?.trim())).toEqual([
    'Forgejo',
    'GitHub',
  ]);
  for (const heading of headings) {
    expect(
      heading.querySelector('svg.forge-mark')?.getAttribute('aria-hidden'),
    ).toBe('true');
  }
});
