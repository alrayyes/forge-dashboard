import { afterEach, expect, test, vi } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import {
  dashboardRead,
  resetDashboardRead,
  settleDashboardRead,
} from '../../data/dashboard-read.svelte.js';
import RepositoriesSection from './RepositoriesSection.svelte';

// What was saved here is still shown when the section is opened again before
// the next read, and the pages that read the held answer see it too (#8702).

const repo = {
  forge: 'alpha',
  fullName: 'example/one',
  url: 'https://example.test/example/one',
  hasWebhook: true,
  canManageWebhooks: true,
  ignored: false,
  ignoredPRs: false,
  ignoredIssues: false,
  autoUpdateBranch: false,
  rebaseBots: false,
};

const answer = (generatedAt: string) =>
  ({
    generatedAt,
    forges: [],
    pullRequests: [],
    issues: [],
    repos: [{ ...repo }],
    repoDefaults: { autoUpdateBranch: false, rebaseBots: false },
    firstRefreshDone: true,
  }) as never;

const realFetch = window.fetch;

afterEach(() => {
  window.fetch = realFetch;
  vi.restoreAllMocks();
  resetDashboardRead();
  document.body.replaceChildren();
});

async function open() {
  window.fetch = (() =>
    Promise.resolve(
      new Response(null, { status: 204 }),
    )) as unknown as typeof fetch;
  await page.viewport(1280, 800);
  settleDashboardRead(answer('2026-01-01T00:00:00Z'));
  return render(RepositoriesSection);
}

const toggle = () =>
  page.getByRole('button', {
    name: 'Auto-update on example/one',
    exact: true,
  });
const byDefault = () =>
  page.getByRole('switch', { name: 'Auto-update', exact: true });

test('a saved row is still saved after a remount', async () => {
  const first = await open();
  await toggle().click();
  await expect.element(toggle()).toHaveAttribute('aria-pressed', 'true');
  await first.unmount();

  await render(RepositoriesSection);
  await expect.element(toggle()).toHaveAttribute('aria-pressed', 'true');
  expect(dashboardRead.data?.repos).toMatchObject([{ autoUpdateBranch: true }]);
});

test('a saved default is still saved after a remount', async () => {
  vi.spyOn(window, 'confirm').mockReturnValue(true);
  const first = await open();
  await byDefault().click();
  await expect.element(byDefault()).toBeChecked();
  await first.unmount();

  await render(RepositoriesSection);
  await expect.element(byDefault()).toBeChecked();
  await expect.element(toggle()).toHaveAttribute('aria-pressed', 'true');
});

test('a read made before the save does not undo it on screen', async () => {
  await open();
  await toggle().click();
  await expect.element(toggle()).toHaveAttribute('aria-pressed', 'true');

  settleDashboardRead(answer('2026-01-01T00:00:01Z'));
  await new Promise((done) => setTimeout(done, 50));
  await expect.element(toggle()).toHaveAttribute('aria-pressed', 'true');
});

test('a read that waited behind the save does not undo it either', async () => {
  await open();
  let answerWrite!: (res: Response) => void;
  window.fetch = (() =>
    new Promise<Response>(
      (done) => (answerWrite = done),
    )) as unknown as typeof fetch;
  await toggle().click();
  settleDashboardRead(answer('2026-01-01T00:00:01Z'));
  await new Promise((done) => setTimeout(done, 50));
  answerWrite(new Response(null, { status: 204 }));
  await new Promise((done) => setTimeout(done, 50));
  await expect.element(toggle()).toHaveAttribute('aria-pressed', 'true');
});
