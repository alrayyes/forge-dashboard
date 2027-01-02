import { afterEach, beforeEach, expect, test } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import {
  resetDashboardRead,
  settleDashboardRead,
} from '#lib/data/dashboard-read.svelte.js';
import { teachShippedForges } from '#lib/data/forges-fixture.js';
import Branches from './+page.svelte';

// One notice per account names everything it has not accepted, and takes the
// place of the advisories notice that only a permission would fix (#8044).

const realFetch = window.fetch;
const URL_ = '/api/v1/connections/github/app/unaccepted';

const account = (...names: string[]) => ({
  forge: 'github',
  account: 'demo-lab',
  url: 'https://example.com/apps/board/installations/new',
  permissions: names.map((name) => ({ name, required: 'read' })),
});

let accounts: object[] = [];

function settle(advisories?: object) {
  const branch = {
    forge: 'github',
    fullName: 'demo-lab/app',
    url: 'https://example.test/demo-lab/app',
    branch: 'main',
    status: 'passed',
    commit: {
      sha: 'd98f3c2',
      subject: 'fix: a change',
      author: 'somebody',
      committedAt: new Date().toISOString(),
    },
    failingJobs: [],
    finishedAt: new Date().toISOString(),
    durationSeconds: 60,
    runUrl: 'https://example.test/run',
    staleSince: null,
    ...(advisories ? { advisories } : {}),
  };
  settleDashboardRead({
    generatedAt: new Date().toISOString(),
    forges: [],
    repos: [],
    pullRequests: [],
    issues: [],
    firstRefreshDone: true,
    mainBranches: {
      generatedAt: new Date().toISOString(),
      forges: [],
      counts: { failed: 0, running: 0, none: 0, passed: 1, total: 1 },
      branches: [branch],
    },
  } as never);
}

beforeEach(() => {
  teachShippedForges();
  window.fetch = ((url: string) =>
    String(url) === URL_
      ? Promise.resolve(
          new Response(JSON.stringify({ accounts }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          }),
        )
      : new Promise<Response>(() => {})) as unknown as typeof fetch;
});

afterEach(() => {
  window.fetch = realFetch;
  resetDashboardRead();
  for (const cookie of document.cookie.split(';')) {
    const name = cookie.split('=')[0].trim();
    // biome-ignore lint/suspicious/noDocumentCookie: clearing test state
    if (name) document.cookie = `${name}=; max-age=0; path=/`;
  }
  localStorage.clear();
});

const notice = () => page.getByTestId('permissions-notice');
const text = (at: ReturnType<typeof page.getByTestId>) =>
  at.query()?.textContent?.replace(/\s+/g, ' ') ?? '';

test('one notice names what an account still has to accept', async () => {
  accounts = [account('secret_scanning_alerts', 'deployments')];
  settle();
  await render(Branches);

  await expect
    .poll(() => text(notice()))
    .toMatch(/Some things can't be read yet/);
  await expect
    .poll(() => text(notice()))
    .toMatch(
      /demo-lab hasn't accepted these read-only permissions: Secret scanning alerts, Deployments\./,
    );
  await expect
    .element(notice().getByRole('link', { name: /Review permissions/ }))
    .toHaveAttribute(
      'href',
      'https://example.com/apps/board/installations/new',
    );
});

test('Not now puts the notice away, and keeps it away', async () => {
  accounts = [account('deployments')];
  settle();
  const first = await render(Branches);

  await notice().getByRole('button', { name: 'Not now' }).click();
  await expect.element(notice()).not.toBeInTheDocument();
  await first.unmount();

  await render(Branches);
  await expect.element(page.getByTestId('all-green')).toBeVisible();
  await expect.element(notice()).not.toBeInTheDocument();
});

const unread = { state: 'unknown', count: 0, reason: 'refused' };

test('the advisories notice gives way when a permission is the reason', async () => {
  accounts = [account('vulnerability_alerts')];
  settle(unread);
  await render(Branches);

  await expect.element(notice()).toBeVisible();
  await expect
    .element(page.getByTestId('advisories-notice'))
    .not.toBeInTheDocument();
});

test('the advisories notice stays when the account can read them', async () => {
  accounts = [account('deployments')];
  settle(unread);
  await render(Branches);

  await expect.element(notice()).toBeVisible();
  await expect.element(page.getByTestId('advisories-notice')).toBeVisible();
});
