import axe from 'axe-core';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import { resetDashboardRead } from '#lib/data/dashboard-read.svelte.js';
import { factsOf } from '../../../../tests/check-facts';
import { mockFeed } from '../../../.storybook/mock-feed';
import Branches from './+page.svelte';
import '../../style.css';

// A failed branch's failed jobs as chips (#6142): up to three, then "+N more",
// each a button that opens the pipeline panel on that job. Layout and focus, so
// real styles and boxes are needed.

const JOBS = ['lint', 'unit', 'e2e-playwright', 'build', 'docs'];
const branch = {
  forge: 'foundry',
  fullName: 'acme/ingress-controller',
  url: 'https://example.com/acme/ingress-controller',
  branch: 'main',
  status: 'failed',
  commit: {
    sha: 'd98f3c2',
    subject: 'fix: change',
    author: 'sre-dev',
    committedAt: new Date(Date.now() - 30 * 60_000).toISOString(),
  },
  failingJobs: JOBS,
  finishedAt: new Date(Date.now() - 12 * 60_000).toISOString(),
  durationSeconds: 252,
  runUrl: 'https://example.com/acme/ingress-controller/actions/runs/1',
  checks: {},
  latestRelease: null,
  staleSince: null,
};
const list = (branches: unknown[]) => ({
  generatedAt: new Date().toISOString(),
  forges: [],
  counts: {
    failed: branches.length,
    running: 0,
    passed: 0,
    none: 0,
    total: branches.length,
  },
  branches,
});
const checks = JOBS.map((name, i) => ({
  name,
  ...factsOf('failure'),
  url: branch.runUrl,
  jobId: i + 1,
}));

let restore: () => void = () => {};
let streams = 0;
async function draw(width = 1280, jobs = JOBS) {
  const answer = () => ({ checks });
  const extra = [
    {
      match: /\/api\/v1\/main-branches/,
      body: list([{ ...branch, failingJobs: jobs }]),
    },
  ];
  restore = mockFeed(answer, extra);
  await page.viewport(width, 900);
  const screen = await render(Branches);
  await expect
    .poll(
      () => document.querySelectorAll('[data-testid="main-branch-row"]').length,
    )
    .toBe(1);
  // The page attaches its own stream to the feed; the stand-in goes on top.
  restore();
  restore = mockFeed(answer, extra);
  // The page's own stream is the inert one, so nothing but the stand-in
  // can touch the feed mid-test.
  expect(streams).toBeGreaterThan(0);
  return screen;
}
// A loaded runner can take well over the default poll second to draw the panel.
const SLOW = { timeout: 10_000 };
const chips = () => [
  ...document.querySelectorAll<HTMLElement>('[data-testid="failed-job-chip"]'),
];

beforeEach(() => {
  localStorage.clear();
  // The page opens its own stream to a server that isn't there. Its error
  // lands whenever the browser gets round to it, and drops the lists the
  // stand-in feed gave the dialog, so a second open waits for a list that
  // never comes (#8197). The stand-in is the only stream.
  streams = 0;
  vi.stubGlobal(
    'EventSource',
    class {
      constructor() {
        streams++;
      }
      addEventListener() {}
      removeEventListener() {}
      close() {}
    },
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
  document.querySelector('dialog')?.close();
  restore();
  resetDashboardRead();
  localStorage.clear();
  document.documentElement.removeAttribute('data-theme');
});

test('three chips and "+2 more" replace the Failing line, in a group named Failed jobs', async () => {
  await draw();

  expect(document.body.textContent).not.toContain('Failing:');
  expect(
    chips().map((c) => c.querySelector('.job-chip-name')?.textContent?.trim()),
  ).toEqual(['lint', 'unit', 'e2e-playwright']);
  await expect
    .element(page.getByRole('group', { name: 'Failed jobs' }))
    .toBeVisible();
  await expect
    .element(page.getByRole('button', { name: 'lint failed' }))
    .toBeVisible();
  await expect
    .element(page.getByRole('button', { name: '+2 more failed jobs' }))
    .toBeVisible();
  // No visible "Failed jobs" label: the group's name is for a screen reader.
  expect(document.querySelector('.job-chips')?.textContent).not.toContain(
    'Failed jobs',
  );
});

test('a branch with three or fewer failed jobs has no "+N more"', async () => {
  await draw(1280, ['lint', 'unit']);

  expect(chips()).toHaveLength(2);
  expect(document.querySelector('[data-testid="failed-job-more"]')).toBeNull();
});

test('a chip opens the pipeline panel on its job, focused; "+N more" opens it plain', async () => {
  await draw();

  chips()[2].click();
  // The page loads the dialog on its own time, so the click can beat it.
  await expect
    .poll(() => document.getElementById('pipeline-dialog'), SLOW)
    .not.toBeNull();
  const dialog = document.getElementById(
    'pipeline-dialog',
  ) as HTMLDialogElement;
  await expect.poll(() => dialog.open).toBe(true);
  await expect
    .poll(() => dialog.querySelectorAll('.pipeline-check').length, SLOW)
    .toBe(JOBS.length);
  await expect
    .poll(() => document.activeElement?.classList.contains('pipeline-check'), {
      message: dialog.textContent?.slice(0, 300),
    })
    .toBe(true);
  expect(
    document.activeElement?.querySelector('.pipeline-check-name')?.textContent,
  ).toBe('e2e-playwright');
  await userEvent.keyboard('{Escape}');
  await expect.poll(() => dialog.open).toBe(false);
  expect(document.activeElement).toBe(chips()[2]);

  (
    document.querySelector('[data-testid="failed-job-more"]') as HTMLElement
  ).click();
  await expect.poll(() => dialog.open).toBe(true);
  await expect
    .poll(() => dialog.querySelectorAll('.pipeline-check').length, SLOW)
    .toBe(JOBS.length);
  expect(document.activeElement?.classList.contains('pipeline-check')).toBe(
    false,
  );
});

for (const width of [390, 768, 1280]) {
  for (const scheme of ['light', 'dark']) {
    test(`chips are reachable and axe clean at ${width}px, ${scheme}`, async () => {
      document.documentElement.setAttribute('data-theme', scheme);
      await draw(width);

      for (const chip of [
        ...chips(),
        document.querySelector<HTMLElement>(
          '[data-testid="failed-job-more"]',
        ) as HTMLElement,
      ]) {
        const box = chip.getBoundingClientRect();
        expect(box.height).toBeGreaterThanOrEqual(width <= 760 ? 44 : 24);
        expect(box.right).toBeLessThanOrEqual(width);
      }
      expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
      const result = await axe.run(document.body, {
        runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'],
      });
      expect(result.violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
    });
  }
}
