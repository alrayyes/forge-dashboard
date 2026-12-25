import axe from 'axe-core';
import { afterEach, expect, test } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import Branches from '../routes/(app)/+page.svelte';
import { resetDashboardRead } from './dashboard-read.svelte.js';
import '../style.css';

// The columns of a Branches row (#8461): repository, commit, who and when,
// and CI above 1103px; stacked at and below it.

const realFetch = window.fetch;
const ago = (ms: number) => new Date(Date.now() - ms).toISOString();

type Extra = Record<string, unknown> & { commit?: unknown };

function row(fullName: string, extra: Extra = {}) {
  return {
    forge: 'foundry',
    fullName,
    url: `https://example.com/${fullName}`,
    branch: 'main',
    status: 'passed',
    commit: commit(),
    failingJobs: [],
    finishedAt: ago(10 * 60_000),
    durationSeconds: 80,
    runUrl: `https://example.com/${fullName}/actions/runs/1`,
    checks: {},
    latestRelease: null,
    staleSince: null,
    ...extra,
  };
}

function commit(extra: Record<string, unknown> = {}) {
  return {
    sha: 'd98f3c2',
    subject: 'fix: retry a dropped connection once before giving up',
    author: 'demo-owner',
    authorUrl: 'https://example.com/demo-owner',
    authorAvatarUrl: '',
    committedAt: ago(7 * 60_000),
    ...extra,
  };
}

const BRANCHES = [
  row('demo-org/widgets', {
    status: 'running',
    finishedAt: null,
    durationSeconds: null,
    visibility: 'public',
    stars: 48,
    forks: 6,
  }),
  row('demo-org/forge-widgets-client-python', {
    commit: commit({ author: 'dependabot[bot]' }),
  }),
  row('demo-org/notes', {
    status: 'none',
    finishedAt: null,
    durationSeconds: null,
    runUrl: '',
  }),
  row('demo-org/bare', {
    status: 'none',
    commit: null,
    finishedAt: null,
    durationSeconds: null,
    runUrl: '',
  }),
];

async function draw(width: number, branches: unknown[] = BRANCHES) {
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
  await expect.poll(() => rows().length).toBe(branches.length);
  await document.fonts.ready;
}

const rows = () => [
  ...document.querySelectorAll<HTMLElement>('[data-testid="main-branch-row"]'),
];
const rowOf = (name: string) =>
  rows().find(
    (r) => r.querySelector<HTMLElement>('.mb-repo')?.title === name,
  ) as HTMLElement;
const part = (name: string, selector: string) =>
  rowOf(name).querySelector<HTMLElement>(selector) as HTMLElement;
const box = (name: string, selector: string) =>
  part(name, selector).getBoundingClientRect();
const words = (el: Element) =>
  (el.textContent ?? '').replace(/\s+/g, ' ').trim();

const WIDGETS = 'demo-org/widgets';
const PYTHON = 'demo-org/forge-widgets-client-python';
const NOTES = 'demo-org/notes';
const BARE = 'demo-org/bare';
const COLUMNS = ['.mb-top', '.mb-commit', '.mb-who', '.ci-slot'];

afterEach(() => {
  window.fetch = realFetch;
  resetDashboardRead();
  localStorage.clear();
});

test.each([1104, 1280])(
  'at %ipx the four columns line up from row to row',
  async (width) => {
    await draw(width);

    for (const name of [WIDGETS, PYTHON, NOTES]) {
      const at = COLUMNS.map((c) => box(name, c));
      for (let i = 1; i < at.length; i++)
        expect(at[i].left).toBeGreaterThanOrEqual(at[i - 1].right);
    }
    for (const column of ['.mb-top', '.mb-commit', '.mb-who']) {
      const lefts = [WIDGETS, PYTHON, NOTES, BARE].map(
        (n) => box(n, column).left,
      );
      expect(Math.max(...lefts) - Math.min(...lefts)).toBeLessThan(1);
    }
  },
);

test('at 1280px the pills sit under the name', async () => {
  await draw(1280);

  expect(box(WIDGETS, '.mb-counts').top).toBeGreaterThanOrEqual(
    box(WIDGETS, '.mb-repo').bottom,
  );
});

test.each([1103, 768])(
  'at %ipx the row stacks, with CI on the right',
  async (width) => {
    await draw(width);

    for (const name of [WIDGETS, PYTHON]) {
      const [repo, what, who, ci] = COLUMNS.map((c) => box(name, c));
      expect(what.top).toBeGreaterThanOrEqual(repo.bottom);
      expect(who.top).toBeGreaterThanOrEqual(what.bottom);
      expect(ci.left).toBeGreaterThanOrEqual(what.right);
      expect(ci.top).toBeLessThan(what.top);
    }
  },
);

test.each([390, 320])('at %ipx CI goes on top', async (width) => {
  await draw(width);

  for (const name of [WIDGETS, PYTHON, NOTES])
    expect(box(name, '.ci-slot').bottom).toBeLessThanOrEqual(
      box(name, '.mb-top').top,
    );
});

test.each([1103, 390])(
  'at %ipx the avatar and the date share a line',
  async (width) => {
    await draw(width);

    const name = box(WIDGETS, '.author');
    const date = box(WIDGETS, '.activity-when');
    expect(date.left).toBeGreaterThanOrEqual(name.right);
    expect(date.top).toBeLessThan(name.bottom);
  },
);

test.each([1280, 1104, 1103, 768, 390, 320])(
  'at %ipx nothing is cut off or scrolls sideways',
  async (width) => {
    await draw(width);

    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
    for (const el of document.querySelectorAll<HTMLElement>(
      '.mb-row .activity-when, .mb-row .when-tip-host, .mb-row .mb-subject',
    )) {
      expect(el.scrollWidth).toBeLessThanOrEqual(el.clientWidth + 1);
      expect(el.getBoundingClientRect().right).toBeLessThanOrEqual(width);
    }
  },
);

test('a running row dates the commit, a finished one the run', async () => {
  await draw(1280);

  expect(words(part(WIDGETS, '.mb-who'))).toContain('committed 7 min ago');
  expect(words(rowOf(WIDGETS))).not.toContain('commit made');
  expect(words(part(PYTHON, '.mb-who'))).toContain(
    'finished 10 min ago (ran 1m 20s)',
  );
});

test('the commit column has the subject alone, the next the author', async () => {
  await draw(1280);

  expect(words(part(WIDGETS, '.mb-subject'))).toBe(
    'fix: retry a dropped connection once before giving up',
  );
  expect(words(rowOf(WIDGETS))).not.toContain('by demo-owner');
  const link = part(WIDGETS, '.mb-who a.author-link');
  expect(link.getAttribute('href')).toBe('https://example.com/demo-owner');
  expect(part(WIDGETS, '.author-avatar').dataset.initial).toBe('D');
  expect(words(part(PYTHON, '.author-name'))).toBe('dependabot');
  expect(words(part(PYTHON, '.bot-tag'))).toBe('bot');
});

test('with no run, the date moves to the who column', async () => {
  await draw(1280);

  expect(words(part(NOTES, '.mb-none'))).toBe(
    'No run was found for this branch.',
  );
  expect(part(NOTES, '.mb-none').closest('.mb-commit')).not.toBeNull();
  expect(words(part(NOTES, '.mb-who'))).toContain('demo-owner');
  expect(words(part(NOTES, '.mb-who'))).toContain('committed 7 min ago');
});

test('a row with no commit shows no author or date', async () => {
  await draw(1280);

  expect(words(part(BARE, '.mb-who'))).toBe('');
  expect(words(part(BARE, '.mb-none'))).toBe(
    'No run was found for this branch.',
  );
});

test('an unfinished run with no date still says Running', async () => {
  await draw(1280, [
    row(WIDGETS, { status: 'running', commit: null, finishedAt: null }),
  ]);

  expect(words(part(WIDGETS, '.mb-who'))).toBe('Running');
});

test.each([1280, 320])('at %ipx the rows pass axe', async (width) => {
  await draw(width);

  const results = await axe.run(document.querySelector('.mb-list') ?? document);
  expect(results.violations).toEqual([]);
});
