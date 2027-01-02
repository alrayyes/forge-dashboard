import axe from 'axe-core';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import generated from '../../../../tests/generated/forge-capabilities.json';
import { resetForgeCapabilities } from '../data/forges';
import { teachShippedForges } from '../data/forges-fixture';
import Dashboard from './Dashboard.svelte';

// The headings of a list grouped by repository: forge badge, host, name and
// sync status, and the group select that makes them. The real Dashboard is
// mounted over a stand-in answer from /api/v1/dashboard, with the app's
// styles. Moved from tests/dashboard.spec.ts, "repo group headers: host and
// sync status (#679)" (#5931).

const WCAG = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];
const table = generated as { forges: Record<string, object> };

type Item = Record<string, unknown>;

function pr(over: Item = {}): Item {
  return {
    forge: 'github',
    repo: 'alrayyes/app',
    number: 1,
    title: 'x',
    url: 'https://github.com/alrayyes/app/pull/1',
    author: 'ryan',
    draft: false,
    ci: 'success',
    labels: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    mergeStatus: 'mergeable',
    ...over,
  };
}

const realFetch = window.fetch;
let unstubbed: string[] = [];
let answer: unknown = {};

// What the pop-up reads about a pull request once it opens.
const none = { count: 0, logins: [] };
const details = {
  description: {
    text: '',
    truncated: false,
    edited: false,
    reactions: { thumbsUp: none, thumbsDown: none },
  },
  comments: [],
  commentCount: 0,
  commentsTruncated: false,
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

// The grouping and the filters are kept in storage and cookies, so one test's
// choice would otherwise be the next test's start.
function clean() {
  sessionStorage.clear();
  localStorage.clear();
  for (const cookie of document.cookie.split(';')) {
    const name = cookie.split('=')[0].trim();
    if (name) document.cookie = `${name}=; max-age=0; path=/`;
  }
}

beforeEach(() => {
  // The page keeps its last answer in the tab and draws it before the first
  // read, so a test starts with none.
  clean();
  teachShippedForges();
  // The live stream never connects: the page draws what the read answered.
  vi.stubGlobal(
    'EventSource',
    class {
      addEventListener() {}
      removeEventListener() {}
      close() {}
    },
  );
  window.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
    const path = new URL(String(input), window.location.origin).pathname;
    if (path === '/api/v1/dashboard') return Promise.resolve(json(answer));
    if (path === '/api/v1/pull-requests/details')
      return Promise.resolve(json(details));
    if (path === '/api/v1/status')
      return Promise.resolve(json({ phase: 'ready', version: 'dev' }));
    if (path === '/api/v1/settings/filter-state')
      return Promise.resolve(json({}));
    unstubbed.push(`${init?.method ?? 'GET'} ${path}`);
    return Promise.resolve(json({ error: 'not stubbed' }, 404));
  }) as typeof fetch;
});

afterEach(() => {
  window.fetch = realFetch;
  vi.unstubAllGlobals();
  clean();
  resetForgeCapabilities();
  unstubbed = [];
});

const PRS = [
  pr({ number: 1 }),
  pr({
    number: 2,
    forge: 'forgejo',
    repo: 'ryan/infra',
    url: 'https://git.internal.homelab/ryan/infra/pulls/2',
  }),
  pr({
    number: 3,
    repo: 'alrayyes/wiki',
    url: 'https://github.com/alrayyes/wiki/pull/3',
  }),
];

// Two of the three repositories are known to the page; the wiki is not.
const REPOS = [
  {
    forge: 'github',
    fullName: 'alrayyes/app',
    url: 'https://github.com/alrayyes/app',
    hasWebhook: true,
  },
  {
    forge: 'forgejo',
    fullName: 'ryan/infra',
    url: 'https://git.internal.homelab/ryan/infra',
    hasWebhook: false,
  },
];

async function open() {
  answer = {
    generatedAt: new Date().toISOString(),
    forges: ['github', 'forgejo'].map((forge) => ({
      forge,
      reachable: true,
      repoCount: forge === 'github' ? 2 : 1,
      capabilities: { ...table.forges[forge] },
    })),
    repos: REPOS,
    pullRequests: PRS,
    issues: [],
    openIssueCount: 0,
    readIntervalSeconds: 30,
  };
  await page.viewport(1280, 900);
  const screen = await render(Dashboard, { view: 'pulls' });
  await expect
    .poll(() => document.querySelectorAll('#pr-rows > .row').length)
    .toBe(PRS.length);
  return screen;
}

const select = () => page.getByRole('combobox', { name: 'Group rows by' });
const headings = () =>
  document.querySelectorAll<HTMLElement>('#pr-rows > h3.group-heading');
const header = (name: string) =>
  [...headings()].find((h) => h.textContent?.includes(name)) as HTMLElement;
const part = (name: string, selector: string) =>
  header(name).querySelector(selector) as HTMLElement;

afterEach(() => {
  document.documentElement.removeAttribute('data-theme');
  expect(unstubbed, 'requests with no stubbed answer').toEqual([]);
});

test('a group header shows forge badge, host chip, repo name and status', async () => {
  await open();
  await select().selectOptions('repo');
  await expect.poll(() => headings().length).toBe(3);

  const gh = 'alrayyes/app';
  expect(part(gh, '.forge-badge').textContent?.trim()).toBe('GitHub');
  expect(part(gh, '.group-host').textContent?.trim()).toBe('github.com');
  expect(part(gh, '.group-sync').textContent?.trim()).toBe('Webhook');

  const fj = 'ryan/infra';
  expect(part(fj, '.forge-badge').textContent?.trim()).toBe('Forgejo');
  expect(part(fj, '.group-host').textContent?.trim()).toBe(
    'git.internal.homelab',
  );
  expect(part(fj, '.group-sync').textContent?.trim()).toBe('Polling');

  // The e2e asserted text only; here each part is also on screen.
  for (const [name, selector] of [
    [gh, '.forge-badge'],
    [gh, '.group-host'],
    [gh, '.group-sync'],
    [fj, '.forge-badge'],
    [fj, '.group-host'],
    [fj, '.group-sync'],
  ]) {
    await expect.element(part(name, selector)).toBeVisible();
  }
});

// The grouped headers, in light and dark theme.
for (const theme of ['light', 'dark']) {
  test(`the grouped headers have no axe-core violations in the ${theme} theme`, async () => {
    document.documentElement.setAttribute('data-theme', theme);
    await open();
    await select().selectOptions('repo');
    await expect.poll(() => headings().length).toBe(3);
    expect(document.documentElement.getAttribute('data-theme')).toBe(theme);
    await expect.element(part('ryan/infra', '.group-sync')).toBeVisible();
    const { violations } = await axe.run(document, { runOnly: WCAG });
    expect(violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
  });
}

test('a repo missing from repos[] gets no host or status guess', async () => {
  await open();
  await select().selectOptions('repo');
  await expect.poll(() => headings().length).toBe(3);
  const wiki = [...headings()].filter((h) =>
    h.textContent?.includes('alrayyes/wiki'),
  );
  expect(wiki).toHaveLength(1);
  await expect.element(wiki[0]).toBeVisible();
  expect(wiki[0].querySelectorAll('.group-host')).toHaveLength(0);
  expect(wiki[0].querySelectorAll('.group-sync')).toHaveLength(0);
});

test('the options read "Flat list" and "Group by repository"', async () => {
  await open();
  // The milestone option is in the page, hidden outside Issues (#6248).
  const shown = [
    ...select().element().querySelectorAll('option:not([hidden])'),
  ];
  expect(shown.map((o) => o.textContent?.trim())).toEqual([
    'Flat list',
    'Group by repository',
    'Group by forge',
  ]);
});

test('grouping is reachable and switchable by keyboard alone', async () => {
  await open();
  await expect.element(select()).toBeVisible();
  // Tab to it, as a keyboard user would; a select out of the tab order fails.
  for (let i = 0; i < 40; i++) {
    if (document.activeElement === select().element()) break;
    await userEvent.tab();
  }
  expect(document.activeElement).toBe(select().element());
  await userEvent.keyboard('{ArrowDown}');
  await expect.element(select()).toHaveValue('repo');
  await expect.poll(() => headings().length).toBe(3);
  await userEvent.keyboard('{ArrowUp}');
  await expect.element(select()).toHaveValue('');
  await expect.poll(() => headings().length).toBe(0);
});
