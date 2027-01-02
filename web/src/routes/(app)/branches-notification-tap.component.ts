import axe from 'axe-core';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import { resetDashboardRead } from '#lib/data/dashboard-read.svelte.js';
import { firstRefresh } from '#lib/data/first-refresh.svelte.js';
import { resetForgeCapabilities } from '#lib/data/forges.js';
import { teachShippedForges } from '#lib/data/forges-fixture.js';
import Branches from './+page.svelte';

// The address a tapped notification opens (#8043): the repository's row on
// Branches, with the dialog the notice was about. No server behind it.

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

let rows: Record<string, unknown>[] = [];
let reads = 0;

beforeEach(async () => {
  rows = [branch];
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

// Pushes delivered before Needs you had a page of its own still open `/`.
test.each([
  '?notice=forgejo%3Ademo-org%2Finfra%2397',
  '?line=runner%3Agithub%3Aocto-demo%2Fwidgets%3Ar4',
  '?access=public-9',
  '?open=alerts&repo=github%3Aocto-demo%2Fwidgets',
])('%s goes where its line is', async (search) => {
  const left: string[] = [];
  // Holds the page here, so that where it would have gone can be read.
  const hold = (event: NavigateEvent) => {
    if (event.destination.sameDocument) return;
    event.preventDefault();
    const { pathname, search } = new URL(event.destination.url);
    left.push(`${event.navigationType} ${pathname}${search}`);
  };
  navigation.addEventListener('navigate', hold);
  try {
    history.replaceState(history.state, '', search);
    await render(Branches);
    if (search.startsWith('?open=')) {
      await expect.poll(() => dialog('advisories-dialog')?.open).toBe(true);
      expect(left).toEqual([]);
    } else {
      await expect
        .poll(() => left)
        .toEqual([`replace /needs-you.html${search}`]);
    }
  } finally {
    navigation.removeEventListener('navigate', hold);
  }
});
