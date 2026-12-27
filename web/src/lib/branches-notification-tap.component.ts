import axe from 'axe-core';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import Branches from '../routes/(app)/+page.svelte';
import { resetDashboardRead } from './dashboard-read.svelte.js';
import { firstRefresh } from './first-refresh.svelte.js';
import { resetForgeCapabilities } from './forges.js';
import { teachShippedForges } from './forges-fixture.js';

// The address a tapped notification opens (#8043): the repository's row on
// Branches, with the dialog the notice was about, or a line under Needs you
// (#8888). No server behind it.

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
  history.replaceState(history.state, '', realAddress);
  resetDashboardRead();
  resetForgeCapabilities();
  localStorage.clear();
  firstRefresh.done = undefined;
});

async function tap(open: string) {
  history.replaceState(
    history.state,
    '',
    `?open=${open}&repo=github%3Aocto-demo%2Fwidgets`,
  );
  await render(Branches);
}

const dialog = (id: string) =>
  document.getElementById(id) as HTMLDialogElement | null;

test.each([
  ['alerts', 'advisories-dialog'],
  ['pipeline', 'pipeline-dialog'],
])('%s opens its dialog for the repository, once', async (open, id) => {
  await tap(open);

  await expect.poll(() => dialog(id)?.open).toBe(true);
  expect(dialog(id)?.textContent).toContain('octo-demo/widgets');
  // A reload or a shared address shows the row, not the dialog again.
  expect(new URLSearchParams(location.search).get('open')).toBeNull();
  expect(new URLSearchParams(location.search).get('repo')).toBe(
    'github:octo-demo/widgets',
  );
  const result = await axe.run(document.body, {
    runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'],
  });
  expect(result.violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);

  await userEvent.keyboard('{Escape}');
  await expect.poll(() => dialog(id)?.open).toBe(false);
  // Nothing opened it, so focus goes to the top of the list.
  await expect
    .poll(() => ['filters-button', 'mb-search'])
    .toContain(document.activeElement?.id);
});

test('a row still to come in the first refresh is waited for', async () => {
  firstRefresh.done = false;
  rows = [];
  await tap('pipeline');
  await expect.poll(() => reads).toBeGreaterThan(0);
  expect(dialog('pipeline-dialog')?.open).toBeFalsy();

  rows = [branch];
  firstRefresh.done = true;

  await expect.poll(() => dialog('pipeline-dialog')?.open).toBe(true);
});

test('a repository that is not on the page opens nothing', async () => {
  rows = [{ ...branch, fullName: 'octo-demo/other' }];
  await tap('alerts');

  await expect
    .poll(() => new URLSearchParams(location.search).get('open'))
    .toBeNull();
  expect(dialog('advisories-dialog')?.open).toBeFalsy();
});

async function tapLine(line: string) {
  history.replaceState(history.state, '', `?line=${encodeURIComponent(line)}`);
  await render(Branches);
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
  // Four of each, so the one asked for is past the lines the card keeps.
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

test('a tapped access change shows and focuses its line', async () => {
  changes = [1, 2, 3, 4].map((n) => change(`c${n}`, `demo-user-${n}`));
  history.replaceState(history.state, '', '?access=c4');
  await render(Branches);

  await expect.poll(focused).toContain('demo-user-4');
  expect(new URLSearchParams(location.search).get('access')).toBeNull();
});
