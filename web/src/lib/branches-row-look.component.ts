import axe from 'axe-core';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { cdp, page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import Branches from '../routes/(app)/+page.svelte';
import { resetDashboardRead } from './dashboard-read.svelte.js';
import '../style.css';
import { railColour, tokenColour } from '../rail-colour';

// A Main branches row as one repo's default branch draws it: the repo link, the
// status pill and its slot, the date of the run and the note for a repo with no
// pipeline. The page is mounted with its own read answered, as the e2e spec's
// mocked list was (#1224, #5868, #1961).

const realFetch = window.fetch;
const minutesAgo = (n: number) =>
  new Date(Date.now() - n * 60_000).toISOString();

type Status = 'failed' | 'running' | 'passed' | 'none';

function row(fullName: string, status: Status, index: number) {
  const none = status === 'none';
  return {
    forge: 'foundry',
    fullName,
    url: `https://example.com/${fullName}`,
    branch: 'main',
    status,
    // The page lists the newest commit first, so each row is a minute older.
    commit: none
      ? null
      : {
          sha: 'd98f3c2',
          subject: `fix: change in ${fullName}`,
          author: 'sre-dev',
          committedAt: minutesAgo(30 + index),
        },
    failingJobs: status === 'failed' ? ['lint', 'e2e-playwright'] : [],
    finishedAt: status === 'running' || none ? null : minutesAgo(12),
    durationSeconds: status === 'running' || none ? null : 252,
    runUrl: `https://example.com/${fullName}/actions/runs/1`,
    checks: {},
    latestRelease: null,
    staleSince: null,
  };
}

// The e2e spec's mixed list: two failed, one running, two passed, one with no
// pipeline, in this order.
const MIXED = [
  row('acme/ingress-controller', 'failed', 0),
  row('infra/homelab', 'failed', 1),
  row('alrayyes/forge-dashboard', 'running', 2),
  row('acme/auth-service', 'passed', 3),
  row('acme/billing', 'passed', 4),
  row('infra/wiki', 'none', 5),
];

const body = (branches: ReturnType<typeof row>[]) => ({
  generatedAt: new Date().toISOString(),
  forges: [],
  counts: {
    failed: branches.filter((b) => b.status === 'failed').length,
    running: branches.filter((b) => b.status === 'running').length,
    passed: branches.filter((b) => b.status === 'passed').length,
    none: branches.filter((b) => b.status === 'none').length,
    total: branches.length,
  },
  branches,
});

async function draw(branches = MIXED, width = 1280) {
  window.fetch = ((input: RequestInfo | URL) => {
    const at = String(input instanceof Request ? input.url : input);
    return Promise.resolve(
      at.includes('/api/v1/main-branches')
        ? new Response(JSON.stringify(body(branches)), { status: 200 })
        : new Response('{}', { status: 404 }),
    );
  }) as typeof fetch;
  await page.viewport(width, 900);
  const screen = await render(Branches);
  await expect.poll(() => rows().length).toBe(branches.length);
  return screen;
}

const rows = () => [
  ...document.querySelectorAll<HTMLElement>('[data-testid="main-branch-row"]'),
];
const slotOf = (n: number) =>
  rows()[n].querySelector('.ci-slot') as HTMLElement;

const motion = (value: 'reduce' | 'no-preference') =>
  cdp().send('Emulation.setEmulatedMedia', {
    features: [{ name: 'prefers-reduced-motion', value }],
  });

beforeEach(() => {
  localStorage.clear();
});

afterEach(async () => {
  window.fetch = realFetch;
  resetDashboardRead();
  await motion('no-preference');
  localStorage.clear();
});

test('the repo link opens in a new tab and says so', async () => {
  await draw();

  const link = rows()[0].querySelector('a.mb-repo') as HTMLAnchorElement;
  expect(link.getAttribute('target')).toBe('_blank');
  expect(link.getAttribute('rel')).toMatch(/noopener/);
  await expect
    .element(
      page.getByRole('link', {
        name: /acme\/ingress-controller.*opens in a new tab/,
      }),
    )
    .toBeVisible();
  // The name starts with the words on screen (WCAG 2.5.3).
  const name = page
    .getByRole('link', { name: /opens in a new tab/ })
    .first()
    .element() as HTMLElement;
  expect(name).toBe(link);
});

test('the repo link carries the full owner/name as hover text (#1961)', async () => {
  await draw([row('alrayyes/forge-dashboard', 'passed', 0)]);

  expect(document.querySelector('.mb-repo')?.getAttribute('title')).toBe(
    'alrayyes/forge-dashboard',
  );
});

test('every row with a pipeline has a pill button named for its status, and there is no Show output', async () => {
  await draw();

  expect(document.body.textContent).not.toContain('Show output');
  expect(document.querySelectorAll('.mb-action, .mb-actions')).toHaveLength(0);
  for (const [n, word] of [
    [0, 'Failed'],
    [2, 'Running'],
    [3, 'Passed'],
  ] as const) {
    const control = rows()[n].querySelector('.ci-slot .ci-pill') as HTMLElement;
    expect(control.tagName).toBe('BUTTON');
    await expect
      .element(page.elementLocator(control))
      .toHaveAccessibleName(new RegExp(`^${word}\\b`));
  }
});

test('the status pill is the pull request board pill: 24px on desktop, 44px on a phone', async () => {
  await draw();
  const pill = () =>
    rows()[0].querySelector('.ci-slot .ci-pill') as HTMLElement;

  await expect
    .poll(() => pill().getBoundingClientRect().height)
    .toBeGreaterThanOrEqual(24);
  for (const n of [0, 2, 3]) {
    const own = rows()[n].querySelector('.ci-slot .ci-pill') as HTMLElement;
    await expect
      .poll(() => own.getBoundingClientRect().width, {
        message: `row ${n} status pill is 24px wide on desktop`,
      })
      .toBeGreaterThanOrEqual(24);
  }

  await page.viewport(390, 844);
  await expect
    .poll(() => pill().getBoundingClientRect().height, {
      message: 'status pill is 44px tall on a phone',
    })
    .toBeGreaterThanOrEqual(44);
});

test('a row dates its run in a <time> with the same dismissible tip as the lists (#5868)', async () => {
  await draw();

  const when = rows()[0].querySelector(
    '.mb-when .when-tip-host',
  ) as HTMLElement;
  expect(when.textContent).toContain('finished 12 min ago (ran 4m 12s)');
  const stamp = when.querySelector('time')?.getAttribute('datetime');
  expect(Number.isNaN(Date.parse(stamp ?? ''))).toBe(false);

  when.focus();
  await userEvent.keyboard('{Shift>}{Tab}{/Shift}');
  await userEvent.keyboard('{Tab}');
  expect(document.activeElement).toBe(when);
  const tip = when.querySelector('.when-tip') as HTMLElement;
  await expect.poll(() => getComputedStyle(tip).visibility).not.toBe('hidden');
  expect(tip.textContent).toContain('Committed');
  expect(tip.textContent).toContain('Finished');

  await userEvent.keyboard('{Escape}');
  await expect
    .poll(
      () =>
        tip.getBoundingClientRect().height === 0 ||
        getComputedStyle(tip).visibility === 'hidden' ||
        getComputedStyle(tip).display === 'none',
    )
    .toBe(true);
  expect(document.activeElement).toBe(when);
  const result = await axe.run(document.body, {
    runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'],
  });
  expect(result.violations.map((v) => v.id)).toEqual([]);
});

test('No pipeline is a quiet outlined note, neither a state nor an outcome', async () => {
  await draw();
  const note = slotOf(5).querySelector('.attr-chip') as HTMLElement;

  expect(note.textContent?.trim()).toBe('No pipeline');
  expect(slotOf(5).querySelectorAll('.ci-pill')).toHaveLength(0);
  // Right edge on the slot's right edge, as tall as the pills.
  await expect
    .poll(
      () => {
        const slot = slotOf(5).getBoundingClientRect();
        const box = note.getBoundingClientRect();
        return Math.abs(box.right - slot.right);
      },
      { message: 'the note ends on the slot right edge' },
    )
    .toBeLessThan(0.5);
  await expect
    .poll(
      () =>
        note.getBoundingClientRect().height ===
        (
          slotOf(0).querySelector('.ci-pill') as HTMLElement
        ).getBoundingClientRect().height,
      { message: 'the note is as tall as the pills' },
    )
    .toBe(true);
  const probe = document.createElement('span');
  document.body.append(probe);
  const states = ['--good', '--warning', '--critical', '--queued'].map((t) => {
    probe.style.color = `var(${t})`;
    return getComputedStyle(probe).color;
  });
  probe.remove();
  const style = getComputedStyle(note);
  expect({
    background: style.backgroundColor,
    border: style.borderTopWidth,
    animation: style.animationName,
    isState: states.includes(style.color),
  }).toEqual({
    background: 'rgba(0, 0, 0, 0)',
    border: '1px',
    animation: 'none',
    isState: false,
  });
});

test('the running glyph keeps still under reduced motion', async () => {
  await motion('reduce');
  await draw();
  const pill = slotOf(2).querySelector('.ci-pill') as HTMLElement;
  const shape = (name: string) =>
    pill.querySelector(
      `.ci-label:not(.ci-label-over) svg[data-glyph="${name}"]`,
    ) as SVGElement;

  expect(getComputedStyle(shape('arc')).display).toBe('none');
  expect(getComputedStyle(shape('clock')).display).not.toBe('none');
  expect(
    document
      .getAnimations()
      .filter((a) => a.playState === 'running')
      .map((a) => a.id),
  ).toEqual([]);
});

test('each row draws a rail in the colour of the words for its state (#6930)', async () => {
  await draw();

  expect(rows().map(railColour)).toEqual(
    [
      '--critical',
      '--critical',
      '--warning',
      '--good',
      '--good',
      '--neutral',
    ].map(tokenColour),
  );
});
