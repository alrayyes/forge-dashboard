import axe from 'axe-core';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import { resetDashboardRead } from '#lib/data/dashboard-read.svelte.js';
import { factsOf } from '../../../../tests/check-facts';
import { mockFeed } from '../../../.storybook/mock-feed';
import Branches from './+page.svelte';
import '../../style.css';

// A branch row says a rerun is queued (#8423), with the panel shut, as a pull
// request row does. The hold ends when the row's run moves on.

const JOBS = ['lint', 'unit'];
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
      match: /\/api\/v1\/main-branches\/rerun-checks/,
      status: 204,
    },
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

const chip = () => document.querySelector('[data-testid="rerun-queued-chip"]');

async function queue() {
  await page.getByRole('button', { name: 'lint failed' }).click();
  await page.getByRole('button', { name: 'Rerun failed checks' }).click(SLOW);
  document.querySelector('dialog')?.close();
  await expect.poll(chip, SLOW).not.toBeNull();
}

test('the row says Rerun queued once the rerun is accepted, with the panel shut', async () => {
  await draw();
  expect(chip()).toBeNull();

  await queue();
  expect(chip()?.textContent).toBe('Rerun queued');
  expect(
    document.querySelector('[data-testid="main-branch-row"]')?.contains(chip()),
  ).toBe(true);
});

for (const width of [390, 768, 1280]) {
  for (const scheme of ['light', 'dark']) {
    test(`the chip is axe clean and inside the row at ${width}px, ${scheme}`, async () => {
      document.documentElement.setAttribute('data-theme', scheme);
      await draw(width);
      await queue();

      const box = (chip() as HTMLElement).getBoundingClientRect();
      expect(box.right).toBeLessThanOrEqual(width);
      expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
      const result = await axe.run(document.body, {
        runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'],
      });
      expect(result.violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
    });
  }
}
