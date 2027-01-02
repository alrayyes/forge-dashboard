import axe from 'axe-core';
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  expect,
  test,
  vi,
} from 'vitest';
import { cdp, page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import {
  closedKindOf,
  compactClosed,
} from '#lib/data/closed-compact-fixture.js';
import {
  resetDashboardRead,
  settleDashboardRead,
} from '#lib/data/dashboard-read.svelte.js';
import { resetForgeCapabilities } from '#lib/data/forges.js';
import { teachShippedForges } from '#lib/data/forges-fixture.js';
import Dashboard from '#lib/page/Dashboard.svelte';
import { dashboardBody } from '../../../../../tests/dashboard-body-helper';
import generated from '../../../../../tests/generated/forge-capabilities.json';
import Insights from './+page.svelte';

// Repo and Author take several values at once and show what matches any of
// them, like Label. Each choice carries the repo's logo or the author's
// avatar, with an initial when there is none. The real pages are mounted over
// a stand-in server, with the app's styles. Moved whole from
// tests/repo-author-multi-select.spec.ts (#5931). Picks carried across a real
// navigation stay in tests/filter-persistence.spec.ts.
//
// Research the control and the decorative images are built on:
//   https://adrianroselli.com/2022/05/under-engineered-multi-selects.html
//   https://www.w3.org/WAI/ARIA/apg/patterns/disclosure/
//   https://www.w3.org/WAI/ARIA/apg/patterns/checkbox/
//   https://www.w3.org/WAI/tutorials/images/decorative/
// https://github.com/alrayyes/forge-dashboard/issues/2538

const NOW = new Date().toISOString();
const IMAGE = btoa(
  '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" fill="#2c7a4b"/></svg>',
);

// New addresses for every test: a picture that failed once is left alone for a
// while, so a reused one would not be asked for again.
let run = 0;
let AVATAR = '';
let NEW_AVATAR = '';
let LOGO = '';
let BROKEN = '';
// The picture addresses the page asked the image proxy for.
let asked: string[] = [];

const proxied = (url: string) =>
  `/api/v1/images?forge=github&url=${encodeURIComponent(url)}&kind=avatar`;

function pr(number: number, author: string, repo: string, extra: object = {}) {
  return {
    forge: 'github',
    repo,
    number,
    title: `Pull request ${number}`,
    url: `https://example.com/pull/${number}`,
    author,
    authorAvatarUrl:
      author === 'alice' ? AVATAR : author === 'bob' ? BROKEN : '',
    draft: false,
    ci: 'success',
    labels: [],
    createdAt: NOW,
    updatedAt: NOW,
    mergeStatus: 'mergeable',
    ...extra,
  };
}

// 1 alice api, 2 bob web, 3 carol web, 4 alice docs.
const fourPulls = () => [
  pr(1, 'alice', 'acme/api'),
  pr(2, 'bob', 'acme/web'),
  pr(3, 'carol', 'acme/web'),
  pr(4, 'alice', 'acme/docs'),
];

const issue = (number: number, author: string, repo: string) => ({
  forge: 'github',
  repo,
  number,
  title: `Issue ${number}`,
  url: `https://example.com/issues/${number}`,
  author,
  authorAvatarUrl: '',
  labels: [],
  createdAt: NOW,
  updatedAt: NOW,
});
const ISSUES = [
  issue(1, 'alice', 'acme/api'),
  issue(2, 'bob', 'acme/web'),
  issue(3, 'carol', 'acme/docs'),
];

const repoEntry = (fullName: string, logoUrl?: string) => ({
  forge: 'github',
  fullName,
  url: `https://github.com/${fullName}`,
  ...(logoUrl ? { logoUrl } : {}),
  hasWebhook: false,
  canManageWebhooks: false,
  ignored: false,
  ignoredPRs: false,
  ignoredIssues: false,
  autoUpdateBranch: false,
});

interface Served {
  prs?: ReturnType<typeof pr>[];
  forges?: ReturnType<typeof forgeHealth>[];
  repos?: ReturnType<typeof repoEntry>[];
}

const body = ({
  prs = fourPulls(),
  forges = [forgeHealth('github', { repoCount: 3 })],
  repos = [
    repoEntry('acme/api', LOGO),
    repoEntry('acme/web'),
    repoEntry('acme/docs'),
  ],
}: Served = {}) =>
  dashboardBody({
    generatedAt: NOW,
    forges,
    pullRequests: prs,
    issues: ISSUES,
    openIssueCount: ISSUES.length,
    repos,
    hiddenDrafts: 0,
  });

const table = generated as { forges: Record<string, object> };

// tests/forge-health-helper.ts imports Playwright, so the entry is built here.
const forgeHealth = (
  forge: 'github' | 'forgejo',
  over: Record<string, unknown> = {},
) => ({
  forge,
  reachable: true,
  repoCount: 1,
  capabilities: { ...table.forges[forge] },
  ...over,
});

const realFetch = window.fetch;
let answer: unknown = {};
let unstubbed: string[] = [];
// The bodies the page sent to save its filters, oldest first.
let saved: { shared?: { author?: string } }[] = [];
// The live stream, so a test can push a later snapshot down it.
let stream: { onmessage: ((e: { data: string }) => void) | null } | null = null;

const json = (value: unknown, status = 200) =>
  new Response(JSON.stringify(value), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

// The filters are kept in a cookie that the next test would read too.
function clearState() {
  for (const cookie of document.cookie.split(';')) {
    const name = cookie.split('=')[0].trim();
    // biome-ignore lint/suspicious/noDocumentCookie: clearing test state
    if (name) document.cookie = `${name}=; max-age=0; path=/`;
  }
  localStorage.clear();
  sessionStorage.clear();
}

function seedCookie(shared: Record<string, string>) {
  // biome-ignore lint/suspicious/noDocumentCookie: seeding a saved pick
  document.cookie = `forge-board-filters=${encodeURIComponent(
    JSON.stringify({ shared }),
  )}; path=/`;
}

// An <img> does not go through fetch, so the pictures are answered in the
// browser: a broken one fails, every other one is a green square.
const session = () =>
  cdp() as unknown as {
    on(event: string, handler: (paused: never) => void): void;
    off(event: string, handler: (paused: never) => void): void;
    send(method: string, params?: object): Promise<unknown>;
  };

async function image({
  requestId,
  request,
}: {
  requestId: string;
  request: { url: string };
}) {
  const url = new URL(request.url).searchParams.get('url') ?? '';
  asked.push(url);
  if (url === BROKEN)
    await session().send('Fetch.failRequest', {
      requestId,
      errorReason: 'Failed',
    });
  else
    await session().send('Fetch.fulfillRequest', {
      requestId,
      responseCode: 200,
      responseHeaders: [{ name: 'Content-Type', value: 'image/svg+xml' }],
      body: IMAGE,
    });
}

beforeAll(async () => {
  session().on('Fetch.requestPaused', image);
  await session().send('Fetch.enable', {
    patterns: [{ urlPattern: '*/api/v1/images*' }],
  });
});

afterAll(async () => {
  await session().send('Fetch.disable');
  session().off('Fetch.requestPaused', image);
});

beforeEach(async () => {
  run += 1;
  AVATAR = `https://avatars.githubusercontent.com/u/1?run=${run}`;
  NEW_AVATAR = `https://avatars.githubusercontent.com/u/9?run=${run}`;
  BROKEN = `https://avatars.githubusercontent.com/u/2?run=${run}`;
  LOGO = `https://repository-images.githubusercontent.com/1/api?run=${run}`;
  asked = [];
  saved = [];
  answer = body();
  stream = null;
  clearState();
  resetDashboardRead();
  teachShippedForges();
  vi.stubGlobal(
    'EventSource',
    class {
      onmessage = null;
      constructor() {
        stream = this;
      }
      addEventListener() {}
      removeEventListener() {}
      close() {}
    },
  );
  window.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
    const path = new URL(String(input), window.location.origin).pathname;
    const method = init?.method ?? 'GET';
    if (path === '/api/v1/dashboard') return Promise.resolve(json(answer));
    if (path === '/api/v1/status')
      return Promise.resolve(json({ phase: 'ready', version: 'dev' }));
    if (closedKindOf(input)) return Promise.resolve(compactClosed(input, []));
    if (path === '/api/v1/settings/filter-state') {
      // Recorded and never given back, so a pick can only come back from the
      // cookie.
      if (method === 'PUT') saved.push(JSON.parse(String(init?.body)));
      return Promise.resolve(json({}));
    }
    unstubbed.push(`${method} ${path}`);
    return Promise.resolve(json({ error: 'not stubbed' }, 404));
  }) as typeof fetch;
  await page.viewport(1280, 900);
});

afterEach(async () => {
  window.fetch = realFetch;
  vi.unstubAllGlobals();
  await cdp().send('Emulation.setEmulatedMedia', { features: [] });
  clearState();
  resetDashboardRead();
  resetForgeCapabilities();
  expect(unstubbed, 'requests with no stubbed answer').toEqual([]);
  unstubbed = [];
});

type Key = 'repo' | 'author';

const all = <T extends Element = HTMLElement>(selector: string) => [
  ...document.querySelectorAll<T>(selector),
];
const one = <T extends Element = HTMLElement>(selector: string) =>
  document.querySelector<T>(selector) as T;

const prRows = () => all('#pr-rows > .row').length;
const issueRows = () => all('#issue-rows > .row').length;

const button = (key: Key) =>
  one<HTMLButtonElement>(`#shared-${key}-filter-button`);
const buttonText = (key: Key) => button(key)?.textContent?.trim();
const panel = (key: Key) => one(`#shared-${key}-filter-panel`);
const inPanel = (key: Key) => page.elementLocator(panel(key));
const boxes = (key: Key) =>
  all<HTMLInputElement>(`#shared-${key}-filter-panel input`);
const offered = (key: Key) => boxes(key).map((box) => box.value);
const picked = (key: Key) =>
  boxes(key)
    .filter((box) => box.checked)
    .map((box) => box.value);
const names = (key: Key) =>
  all(`#shared-${key}-filter-panel .label-filter-option .pick-name`).map(
    (name) => name.textContent,
  );
const option = (key: Key, text: string) =>
  all(`#shared-${key}-filter-panel .label-filter-option`).find((row) =>
    row.querySelector('.pick-name')?.textContent?.includes(text),
  ) as HTMLElement;

async function setPanel(key: Key, open: boolean) {
  if ((button(key).getAttribute('aria-expanded') === 'true') !== open)
    await page.elementLocator(button(key)).click();
}

// Ticks (or unticks) each saved value: open the group, click, close it.
async function toggle(key: Key, ...values: string[]) {
  await setPanel(key, true);
  for (const value of values)
    await page.elementLocator(one(`input[value="${value}"]`)).click();
  await setPanel(key, false);
}

async function clearPicks(key: Key) {
  await setPanel(key, true);
  await page
    .elementLocator(one(`#shared-${key}-filter-panel .label-filter-clear`))
    .click();
  await setPanel(key, false);
}

async function mount(
  view: 'pulls' | 'issues' | 'bots' = 'pulls',
  served?: Served,
) {
  if (served) answer = body(served);
  const screen = await render(Dashboard, { view });
  await expect
    .poll(() => (view === 'issues' ? issueRows() : prRows()), {
      timeout: 5000,
    })
    .toBeGreaterThan(0);
  return screen;
}

async function axeViolations() {
  const result = await axe.run(document.body, {
    runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'],
  });
  return result.violations.map((v) => `${v.id}: ${v.help}`);
}

async function axeInBothSchemes() {
  for (const value of ['light', 'dark']) {
    await cdp().send('Emulation.setEmulatedMedia', {
      features: [{ name: 'prefers-color-scheme', value }],
    });
    expect(await axeViolations(), value).toEqual([]);
  }
}

const twoForges = () => ({
  prs: [
    pr(1, 'alice', 'acme/api'),
    pr(2, 'bob', 'acme/api', { forge: 'forgejo' }),
  ],
  forges: [forgeHealth('github'), forgeHealth('forgejo')],
});

test('two repos list the pull requests in either, and the button counts them', async () => {
  await mount();
  await expect.poll(prRows).toBe(4);
  expect(buttonText('repo')).toBe('All repos');

  await toggle('repo', 'github:acme/api', 'github:acme/web');

  await expect.poll(prRows).toBe(3);
  expect(buttonText('repo')).toBe('2 repos');
  expect(button('repo').getAttribute('aria-label')).toBe(
    'Filter by repo: 2 repos',
  );
  expect(picked('repo')).toEqual(['github:acme/api', 'github:acme/web']);
});

test('two authors list the pull requests by either, and one names itself', async () => {
  await mount();
  await toggle('author', 'github:alice');
  await expect.poll(() => buttonText('author')).toBe('alice');
  await expect.poll(prRows).toBe(2);

  await toggle('author', 'github:bob');
  await expect.poll(() => buttonText('author')).toBe('2 authors');
  await expect.poll(prRows).toBe(3);
});

test('a repo and an author together narrow each other', async () => {
  await mount();
  await toggle('author', 'github:alice');
  await expect.poll(prRows).toBe(2);
  // Each control offers what the others leave: alice works in api and docs.
  await expect
    .poll(() => offered('repo'))
    .toEqual(['github:acme/api', 'github:acme/docs']);

  await toggle('repo', 'github:acme/api', 'github:acme/docs');
  await expect.poll(() => buttonText('repo')).toBe('2 repos');
  expect(prRows()).toBe(2);
  expect(offered('author')).toEqual(['github:alice']);
});

test('Clear empties the list and shows everything again', async () => {
  await mount();
  await toggle('author', 'github:alice', 'github:bob');
  await expect.poll(prRows).toBe(3);

  await clearPicks('author');

  await expect.poll(prRows).toBe(4);
  expect(buttonText('author')).toBe('All authors');
});

test('the Issues page filters by several repos and authors too', async () => {
  await mount('issues');
  await expect.poll(issueRows).toBe(3);

  await toggle('repo', 'github:acme/api', 'github:acme/docs');
  await expect.poll(issueRows).toBe(2);

  await clearPicks('repo');
  await expect.poll(issueRows).toBe(3);
  await toggle('author', 'github:bob', 'github:carol');
  await expect.poll(issueRows).toBe(2);
  expect(buttonText('author')).toBe('2 authors');
});

test('the Bots page has the same controls', async () => {
  // The filter bar shows only for a list of two or more rows (#3670), and the
  // Bots page lists dependency pull requests.
  await mount('bots', {
    prs: [
      pr(5, 'renovate[bot]', 'acme/api', { kind: 'dependency' }),
      pr(6, 'dependabot', 'acme/web', { kind: 'dependency' }),
    ],
  });
  await expect.poll(() => buttonText('repo')).toBe('All repos');
  expect(buttonText('author')).toBe('All authors');
});

test('a pick made on one page is still two picks on the next', async () => {
  const pulls = await mount();
  await toggle('repo', 'github:acme/api', 'github:acme/docs');
  await pulls.unmount();

  await mount('issues');

  await expect.poll(issueRows).toBe(2);
  expect(buttonText('repo')).toBe('2 repos');
});

test('Insights shares the picks and the controls', async () => {
  seedCookie({
    repo: 'github:acme/api\ngithub:acme/web',
    author: 'github:alice\ngithub:bob',
  });
  settleDashboardRead({ ...body(), firstRefreshDone: true } as never);
  await render(Insights);

  await expect.poll(() => buttonText('repo')).toBe('2 repos');
  await expect.poll(() => buttonText('author')).toBe('2 authors');
  expect(picked('repo')).toEqual(['github:acme/api', 'github:acme/web']);
});

test('a single value saved before there was a list reads back as a list of one', async () => {
  seedCookie({ repo: 'github:acme/api', author: 'github:alice' });
  await mount();

  await expect.poll(prRows).toBe(1);
  expect(buttonText('repo')).toBe('acme/api');
  expect(buttonText('author')).toBe('alice');
  expect(picked('repo')).toEqual(['github:acme/api']);

  await toggle('repo', 'github:acme/docs');
  await expect.poll(() => buttonText('repo')).toBe('2 repos');
});

test('two picks are saved and come back on a fresh mount', async () => {
  const first = await mount();
  await toggle('author', 'github:alice', 'github:bob');
  await expect.poll(prRows).toBe(3);
  // Saving is debounced.
  await expect
    .poll(() => saved.at(-1)?.shared?.author, { timeout: 5000 })
    .toBe('github:alice\ngithub:bob');
  await first.unmount();
  sessionStorage.clear();
  resetDashboardRead();

  await mount();

  await expect.poll(prRows).toBe(3);
  expect(buttonText('author')).toBe('2 authors');
});

test('a saved repo this page does not offer is held, the others stay picked', async () => {
  seedCookie({ repo: 'github:acme/api\ngithub:gone/away' });
  await mount();

  await expect.poll(() => buttonText('repo')).toBe('acme/api');
  await expect
    .poll(() => one('#held-picks')?.textContent)
    .toContain('gone/away');
  expect(picked('repo')).toEqual(['github:acme/api']);
});

test('a repo shows its logo, an author their avatar, an initial otherwise', async () => {
  await mount();
  await setPanel('repo', true);
  const src = (row: HTMLElement) =>
    row.querySelector('.pick-image img')?.getAttribute('src');
  const initial = (row: HTMLElement) =>
    row.querySelector('.pick-initial')?.textContent;
  expect(src(option('repo', 'acme/api'))).toBe(proxied(LOGO));
  expect(src(option('repo', 'acme/web'))).toBeUndefined();
  expect(initial(option('repo', 'acme/web'))).toBe('W');
  await setPanel('repo', false);

  await setPanel('author', true);
  expect(src(option('author', 'alice'))).toBe(proxied(AVATAR));
  expect(src(option('author', 'carol'))).toBeUndefined();
  expect(initial(option('author', 'carol'))).toBe('C');
});

test('an image that fails to load leaves the initial, and images are decorative', async () => {
  await mount();
  await setPanel('author', true);
  const bob = () => option('author', 'bob');
  await expect.poll(() => asked).toContain(BROKEN);
  await expect.poll(() => bob().querySelector('.pick-image img')).toBeNull();
  expect(bob().querySelector('.pick-initial')?.textContent).toBe('B');
  expect(bob().querySelector('.pick-image')?.getAttribute('aria-hidden')).toBe(
    'true',
  );
  const images = all<HTMLImageElement>(
    '#shared-author-filter-panel .pick-image img',
  ).map((img) => ({
    alt: img.getAttribute('alt'),
    referrer: img.referrerPolicy,
  }));
  expect(images.length).toBeGreaterThan(0);
  for (const entry of images)
    expect(entry).toEqual({ alt: '', referrer: 'no-referrer' });
});

test('a plain http avatar is not loaded', async () => {
  await mount('pulls', {
    prs: [
      pr(1, 'dave', 'acme/api', {
        authorAvatarUrl: 'http://avatars.example.com/dave.png',
      }),
      // A second author, so the filter offers a choice.
      pr(2, 'erin', 'acme/api'),
    ],
  });
  await setPanel('author', true);
  const dave = option('author', 'dave');
  expect(dave.querySelector('.pick-image img')).toBeNull();
  expect(dave.querySelector('.pick-initial')?.textContent).toBe('D');
});

test('a plain http repo logo is not loaded', async () => {
  await mount('pulls', {
    prs: [pr(1, 'dave', 'acme/api'), pr(2, 'dave', 'acme/web')],
    forges: [forgeHealth('github')],
    repos: [repoEntry('acme/api', 'http://logos.example.com/api.png')],
  });
  await setPanel('repo', true);
  const api = option('repo', 'acme/api');
  expect(api.querySelector('.pick-image img')).toBeNull();
  expect(api.querySelector('.pick-initial')?.textContent).toBe('A');
});

const chips = () => all('#active-filters .filter-chip');
const chip = (text: string) =>
  chips().find((c) => c.textContent?.includes(text)) as HTMLElement;

test('a ticked value is a chip with its image and its own remove button', async () => {
  await page.viewport(390, 844);
  seedCookie({ repo: 'github:acme/api', author: 'github:alice' });
  await mount();

  await expect.poll(() => chips().length).toBe(2);
  expect(
    chip('acme/api').querySelector('.pick-image img')?.getAttribute('src'),
  ).toBe(proxied(LOGO));
  expect(
    chip('alice').querySelector('.pick-image img')?.getAttribute('src'),
  ).toBe(proxied(AVATAR));

  await page
    .getByRole('button', { name: 'Remove filter: Author alice' })
    .click();
  await expect.poll(() => chips().length).toBe(1);
  await expect.poll(prRows).toBe(1);
  expect(buttonText('author')).toBe('alice');
});

test('a repo name on two forges is listed under a heading per forge', async () => {
  await mount('pulls', twoForges());
  await expect.poll(prRows).toBe(2);

  await setPanel('repo', true);
  expect(
    all('#shared-repo-filter-panel .pick-group-heading').map(
      (h) => h.textContent,
    ),
  ).toEqual(['Forgejo', 'GitHub']);
  // Each heading is a real group, so the box under it is named by it.
  for (const forge of ['Forgejo', 'GitHub']) {
    const group = inPanel('repo').getByRole('group', { name: forge });
    expect(group.elements()).toHaveLength(1);
    expect(
      group.getByRole('checkbox', { name: 'acme/api' }).elements(),
    ).toHaveLength(1);
  }
  await setPanel('repo', false);

  // One of them alone still says which forge it is on.
  await toggle('repo', 'forgejo:acme/api');
  await expect.poll(() => buttonText('repo')).toBe('acme/api (Forgejo)');
  await expect
    .element(page.elementLocator(button('repo')))
    .toHaveAccessibleName('Filter by repo: acme/api (Forgejo)');
  await toggle('repo', 'forgejo:acme/api');

  await toggle('repo', 'forgejo:acme/api', 'github:acme/api');
  await expect.poll(() => buttonText('repo')).toBe('2 repos');
  expect(prRows()).toBe(2);
});

test('has no axe violations with two forges open, light and dark', async () => {
  await mount('pulls', twoForges());
  await setPanel('repo', true);
  await axeInBothSchemes();
});

test('stops at twenty authors: the other boxes are disabled', async () => {
  const user = (i: number) => `user${String(i).padStart(2, '0')}`;
  await mount('pulls', {
    prs: Array.from({ length: 22 }, (_, i) => pr(i + 1, user(i), 'acme/api')),
  });
  await setPanel('author', true);
  for (let i = 0; i < 20; i++)
    await inPanel('author')
      .getByRole('checkbox', { name: user(i) })
      .click();

  await expect.poll(() => buttonText('author')).toBe('20 authors');
  await expect
    .element(inPanel('author').getByRole('checkbox', { name: user(20) }))
    .toBeDisabled();
  expect(panel('author').textContent).toContain('Up to 20');
});

test('a new avatar for a choice keeps keyboard focus on its box', async () => {
  await mount();
  await setPanel('author', true);
  const alice = () => option('author', 'alice');
  const src = () =>
    alice().querySelector('.pick-image img')?.getAttribute('src');
  expect(src()).toBe(proxied(AVATAR));
  const box = alice().querySelector('input') as HTMLInputElement;
  box.focus();
  expect(document.activeElement).toBe(box);

  await expect.poll(() => stream?.onmessage).toBeTruthy();
  // A new author makes the page redraw the list of authors; a changed avatar
  // alone is not a change to a row.
  stream?.onmessage?.({
    data: JSON.stringify(
      dashboardBody({
        generatedAt: NOW,
        forges: [forgeHealth('github', { repoCount: 3 })],
        pullRequests: [
          pr(5, 'dave', 'acme/web'),
          ...fourPulls().map((p) =>
            p.author === 'alice' ? { ...p, authorAvatarUrl: NEW_AVATAR } : p,
          ),
        ],
        issues: ISSUES,
      }),
    ),
  });

  await expect.poll(src).toBe(proxied(NEW_AVATAR));
  expect(document.activeElement).toBe(box);
});

test('opens with Enter, ticks with Space and closes with Escape', async () => {
  await mount();
  button('author').focus();
  await userEvent.keyboard('{Enter}');
  expect(button('author').getAttribute('aria-expanded')).toBe('true');
  await userEvent.keyboard('{Tab}');
  await userEvent.keyboard(' ');
  await expect.poll(() => buttonText('author')).toContain('alice');
  await userEvent.keyboard('{Escape}');
  expect(button('author').getAttribute('aria-expanded')).toBe('false');
  expect(document.activeElement).toBe(button('author'));
});

test('names the choices as plain text beside their images', async () => {
  await mount();
  await expect.poll(() => names('author')).toEqual(['alice', 'bob', 'carol']);
  await expect
    .poll(() => names('repo'))
    .toEqual(['acme/api', 'acme/docs', 'acme/web']);
});

test('has no axe violations open with picks and images, light and dark', async () => {
  await mount();
  await setPanel('repo', true);
  for (const name of ['acme/api', 'acme/web'])
    await inPanel('repo').getByRole('checkbox', { name }).click();
  await axeInBothSchemes();
});

test('on a phone it lives in the Filters sheet with chips and no axe violations', async () => {
  await page.viewport(390, 844);
  // Web has two authors, so the Author filter stays in the bar.
  seedCookie({ repo: 'github:acme/web' });
  await mount();

  await expect.poll(() => chips().length).toBe(1);
  await page.getByRole('button', { name: /^Filters/ }).click();
  await page.elementLocator(button('author')).click();
  const bob = inPanel('author').getByRole('checkbox', { name: 'bob' });
  await bob.click();
  await expect.poll(() => chips().length).toBe(2);
  const row = bob.element().closest('label') as HTMLElement;
  expect(row.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
  await axeInBothSchemes();
  // The chip strip scrolls inside itself; the page does not grow.
  expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(
    window.innerWidth,
  );
});
