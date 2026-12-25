import axe from 'axe-core';
import { afterEach, expect, test } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import Branches from '../routes/(app)/+page.svelte';
import { resetDashboardRead } from './dashboard-read.svelte.js';
import '../style.css';

// The "Deployed" line under a row (#8052). What it says is
// main-branches-deployed.test.ts's; this is the row drawing it.

const realFetch = window.fetch;
const ago = (ms: number) => new Date(Date.now() - ms).toISOString();

function row(fullName: string, extra: Record<string, unknown>) {
  return {
    forge: 'foundry',
    fullName,
    url: `https://example.com/${fullName}`,
    branch: 'main',
    status: 'passed',
    commit: {
      sha: 'd98f3c2',
      subject: 'fix: a change',
      author: 'demo-owner',
      committedAt: ago(3_600_000),
    },
    failingJobs: [],
    finishedAt: ago(1_800_000),
    durationSeconds: 120,
    runUrl: `https://example.com/${fullName}/actions/runs/1`,
    checks: {},
    staleSince: null,
    ...extra,
  };
}

const deployed = [
  {
    environment: 'production',
    state: 'success',
    tag: 'v2.4.1',
    sha: '1234567',
    at: ago(2 * 86_400_000),
    url: 'https://example.com/demo/widgets/actions/runs/7',
  },
  {
    environment: 'staging',
    state: 'success',
    sha: 'd98f3c2',
    at: ago(3_600_000),
  },
];
const failed = [
  {
    environment: 'production',
    state: 'failed',
    tag: 'v1.12.1',
    sha: '7654321',
    at: ago(20 * 60_000),
    url: 'https://example.com/demo/widgets/actions/runs/9',
    live: { tag: 'v1.12.0', sha: 'aaaaaaa' },
  },
];

async function draw(branches: unknown[], width = 1280) {
  window.fetch = ((input: RequestInfo | URL) => {
    const at = String(input instanceof Request ? input.url : input);
    const body = at.includes('/api/v1/main-branches')
      ? { generatedAt: new Date().toISOString(), forges: [], branches }
      : null;
    return Promise.resolve(
      new Response(JSON.stringify(body ?? {}), { status: body ? 200 : 404 }),
    );
  }) as typeof fetch;
  await page.viewport(width, 900);
  await render(Branches);
  await expect
    .poll(
      () => document.querySelectorAll('[data-testid="main-branch-row"]').length,
    )
    .toBe(branches.length);
}

const lines = () => [...document.querySelectorAll<HTMLElement>('.mb-deployed')];
const words = (el: Element) =>
  (el.textContent ?? '').replace(/\s+/g, ' ').trim();

afterEach(() => {
  window.fetch = realFetch;
  // A picked filter is saved, and every test file shares the origin.
  for (const cookie of document.cookie.split(';')) {
    const name = cookie.split('=')[0].trim();
    if (name) document.cookie = `${name}=; max-age=0; path=/`;
  }
  localStorage.clear();
  resetDashboardRead();
});

test('a row with deployments names each environment, and only that row', async () => {
  await draw([
    row('demo/widgets', { deployments: deployed }),
    row('demo/quiet', {}),
  ]);

  expect(lines()).toHaveLength(1);
  expect(words(lines()[0])).toBe(
    'Deployed production v2.4.1 2 d ago staging d98f3c2 1 h ago',
  );
  // #8257: a healthy line carries no run link, even when the server sent one.
  expect(lines()[0].querySelector('a')).toBeNull();
});

test('an environment the branch is ahead of says by how many commits', async () => {
  await draw([
    row('demo/widgets', {
      deployments: [{ ...deployed[0], behind: 5 }, deployed[1]],
    }),
  ]);

  expect(words(lines()[0])).toBe(
    'Deployed production v2.4.1 2 d ago, 5 commits behind staging d98f3c2 1 h ago',
  );
});

test('a failure counts the commits after what is still live', async () => {
  await draw([
    row('demo/widgets', { deployments: [{ ...failed[0], behind: 3 }] }),
  ]);

  expect(words(lines()[0])).toContain(
    'failed 20 min ago, still on v1.12.0, 3 commits behind',
  );
});

test('a failure says what is still live and links the run', async () => {
  await draw([row('demo/widgets', { deployments: failed })]);

  expect(words(lines()[0])).toContain(
    'production v1.12.1 failed 20 min ago, still on v1.12.0',
  );
  expect(lines()[0].querySelector('a')?.getAttribute('href')).toBe(
    'https://example.com/demo/widgets/actions/runs/9',
  );
});

const pill = () => page.getByRole('radio', { name: /Failed deployment/ });

test('the Failed deployment pick is drawn and dimmed with no failure', async () => {
  await draw([row('demo/quiet', { deployments: deployed })]);

  await expect.element(pill()).toHaveAttribute('data-no-match', 'true');
  await expect.element(pill()).toBeEnabled();
});

test('picking Failed deployment keeps only the rows that failed', async () => {
  await draw([
    row('demo/widgets', { deployments: failed }),
    row('demo/quiet', { deployments: deployed }),
  ]);

  await pill().click();

  await expect.poll(() => lines()).toHaveLength(1);
  expect(words(lines()[0])).toContain('production v1.12.1 failed');
});

test('a failure is also under Needs you, and a success is not', async () => {
  await draw([
    row('demo/widgets', { deployments: failed }),
    row('demo/quiet', { deployments: deployed }),
  ]);

  const card = document.querySelector('.needs-you');
  expect(card?.textContent?.replace(/\s+/g, ' ')).toContain(
    'Deployment to production failed for demo/widgets. Still on v1.12.0.',
  );
  expect(card?.querySelectorAll('li')).toHaveLength(1);
});

test('the line stays inside 390px with no axe findings', async () => {
  await draw(
    [row('demo/widgets', { deployments: [...failed, ...deployed.slice(1)] })],
    390,
  );

  expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(390);
  expect((await axe.run(lines()[0])).violations).toEqual([]);
});
