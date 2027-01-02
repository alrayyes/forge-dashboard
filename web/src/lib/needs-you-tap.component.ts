import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import NeedsYouPage from '../routes/(app)/needs-you/+page.svelte';
import { resetDashboardRead } from './data/dashboard-read.svelte.js';
import { firstRefresh } from './data/first-refresh.svelte.js';
import { resetForgeCapabilities } from './data/forges.js';
import { teachShippedForges } from './data/forges-fixture.js';

// The line a tapped notification opens on the "Needs you" page (#8888, #8875).
// No server behind it.

const realFetch = window.fetch;
const realAddress = location.href;

const branch = {
  forge: 'github',
  fullName: 'octo-demo/widgets',
  url: 'https://example.test/octo-demo/widgets',
  branch: 'main',
  status: 'awaiting_approval',
  commit: {
    sha: 'd98f3c2',
    subject: 'fix: a change',
    author: 'somebody',
    committedAt: new Date().toISOString(),
  },
  failingJobs: [],
  finishedAt: null,
  durationSeconds: null,
  runUrl: 'https://example.test/octo-demo/widgets/actions/runs/1',
  staleSince: null,
};

const runner = (hideId: string, name: string) => ({
  forge: 'github',
  fullName: 'octo-demo/widgets',
  name,
  hideId,
  noRunnerOnline: false,
  offlineSince: new Date().toISOString(),
  url: 'https://example.test/octo-demo/widgets/settings/actions/runners',
});
const mirror = (hideId: string, host: string) => ({
  forge: 'forgejo',
  fullName: 'octo-demo/mirrored',
  hideId,
  host,
  error: 'The last sync failed.',
  failingSince: new Date().toISOString(),
  mirrors: 1,
});
const failed = (environment: string) => ({
  environment,
  state: 'failed',
  sha: 'd98f3c2',
  tag: '',
  at: new Date().toISOString(),
});

const change = (id: string, subject: string) => ({
  id,
  hideId: id,
  forge: 'github',
  fullName: 'octo-demo/widgets',
  kind: 'collaborator',
  subject,
  at: new Date().toISOString(),
  url: 'https://example.test/octo-demo/widgets/settings/access',
});

let rows: Record<string, unknown>[] = [];
let runners: ReturnType<typeof runner>[] = [];
let mirrors: ReturnType<typeof mirror>[] = [];
let changes: ReturnType<typeof change>[] = [];
let reads = 0;

beforeEach(async () => {
  rows = [branch];
  runners = [];
  mirrors = [];
  changes = [];
  reads = 0;
  teachShippedForges();
  await page.viewport(1280, 844);
  window.fetch = ((input: RequestInfo | URL) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.includes('/api/v1/main-branches') && ++reads)
      return Promise.resolve(
        Response.json({
          generatedAt: new Date().toISOString(),
          forges: [],
          branches: rows,
        }),
      );
    if (url.includes('/api/v1/offline-runners'))
      return Promise.resolve(Response.json({ runners }));
    if (url.includes('/api/v1/push-mirrors'))
      return Promise.resolve(Response.json({ mirrors }));
    if (url.includes('/api/v1/access-changes'))
      return Promise.resolve(Response.json({ changes }));
    return Promise.resolve(new Response('{}', { status: 404 }));
  }) as typeof fetch;
});

afterEach(() => {
  window.fetch = realFetch;
  vi.unstubAllGlobals();
  history.replaceState(history.state, '', realAddress);
  resetDashboardRead();
  resetForgeCapabilities();
  localStorage.clear();
  firstRefresh.done = undefined;
});

async function tapLine(line: string) {
  history.replaceState(history.state, '', `?line=${encodeURIComponent(line)}`);
  await render(NeedsYouPage);
}

const focused = () =>
  document.activeElement?.tagName === 'LI'
    ? (document.activeElement.textContent ?? '')
    : '';

test.each([
  ['runner:github:octo-demo/widgets:r4', 'demo-runner-4'],
  ['mirror:forgejo:octo-demo/mirrored:m4', 'four.example.test'],
  ['deployment:github:octo-demo/widgets:staging-4', 'staging-4'],
])('%s shows and focuses its line under Needs you', async (line, named) => {
  // Four of each, so the one asked for is not simply the first line.
  const each = [1, 2, 3, 4];
  if (line.startsWith('runner'))
    runners = each.map((n) => runner(`r${n}`, `demo-runner-${n}`));
  if (line.startsWith('mirror'))
    mirrors = ['one', 'two', 'three', 'four'].map((w, i) =>
      mirror(`m${i + 1}`, `${w}.example.test`),
    );
  if (line.startsWith('deployment'))
    rows = [
      { ...branch, deployments: each.map((n) => failed(`staging-${n}`)) },
    ];
  await tapLine(line);

  await expect.poll(focused).toContain(named);
  // A reload or a shared address doesn't take the focus again.
  expect(new URLSearchParams(location.search).get('line')).toBeNull();
});

test('a deployment still to come in the first refresh is waited for', async () => {
  // A stream that says nothing: a failing one reads the branches again itself.
  vi.stubGlobal(
    'EventSource',
    class {
      readyState = 0;
      close() {}
      addEventListener() {}
    },
  );
  firstRefresh.done = false;
  rows = [];
  await tapLine('deployment:github:octo-demo/widgets:production');
  await expect.poll(() => reads).toBeGreaterThan(0);

  rows = [{ ...branch, deployments: [failed('production')] }];
  firstRefresh.done = true;

  await expect.poll(focused).toContain('production');
});

test.each([
  'runner:github:octo-demo/widgets:gone',
  'mirror:forgejo:octo-demo/mirrored:gone',
  'deployment:github:octo-demo/widgets:gone',
])('%s, gone since, takes the focus at no later read', async (line) => {
  await tapLine(line);
  await expect.poll(() => reads).toBeGreaterThan(0);
  await new Promise((done) => setTimeout(done, 100));

  runners = [runner('gone', 'demo-runner')];
  mirrors = [mirror('gone', 'example.test')];
  rows = [{ ...branch, deployments: [failed('gone')] }];
  document.dispatchEvent(new Event('visibilitychange'));
  await new Promise((done) => setTimeout(done, 100));

  expect(focused()).toBe('');
});

test('a line once focused takes the focus at no later read', async () => {
  runners = [runner('r1', 'demo-runner-1')];
  await tapLine('runner:github:octo-demo/widgets:r1');
  await expect.poll(focused).toContain('demo-runner-1');
  (document.activeElement as HTMLElement).blur();

  runners = [...runners, runner('r2', 'demo-runner-2')];
  document.dispatchEvent(new Event('visibilitychange'));
  await expect
    .element(page.getByText('demo-runner-2', { exact: false }).first())
    .toBeVisible();
  await new Promise((done) => setTimeout(done, 100));

  expect(focused()).toBe('');
});

test('a tapped access change shows and focuses its line', async () => {
  changes = [1, 2, 3, 4].map((n) => change(`c${n}`, `demo-user-${n}`));
  history.replaceState(history.state, '', '?access=c4');
  await render(NeedsYouPage);

  await expect.poll(focused).toContain('demo-user-4');
  expect(new URLSearchParams(location.search).get('access')).toBeNull();
});
