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
import { cdp, page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import generated from '../../../tests/generated/forge-capabilities.json';
import Bots from '../routes/(app)/bots/+page.svelte';
import Issues from '../routes/(app)/issues/+page.svelte';
import PullRequests from '../routes/(app)/pull-requests/+page.svelte';
import Releases from '../routes/(app)/releases/+page.svelte';
import { resetDashboardRead } from './dashboard-read.svelte.js';
import { AXE_TAGS } from './dialogs/dialog-axe';
import { resetForgeCapabilities } from './forges';
import { teachShippedForges } from './forges-fixture';
import { body as releasesBody } from './releases-fixture';

// The one-line pull request row gave the repo column 168px at every width, so
// a 1920px window cut repository names beside a title track of about 800px.
// The column now grows with the list once the title has room to spare, which
// under the 1400px page cap (#6144) is 12px for a pull request.
// https://github.com/alrayyes/forge-dashboard/issues/470
//
// Moved from tests/pr-repo-column-width.spec.ts (#5931). The real pages are
// mounted over a stand-in answer from /api/v1/dashboard, with the app's
// styles, in a viewport of the width each test names.

// 34 characters each, the longest the column has to show whole.
const NAME_34 = 'example-org/payment-webhook-worker';
const OTHER_34 = 'example-org/customer-export-runner';
const TOO_LONG =
  'example-org/an-unusually-long-repository-name-that-no-column-should-hold';

const LOGO_URL = 'https://example.com/logo.png';
// A 1x1 PNG, as CDP takes it.
const LOGO =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

function pr(number: number, repo: string, over: Record<string, unknown> = {}) {
  return {
    forge: 'forgejo',
    repo,
    number,
    title: `fix(api): retry a webhook delivery that timed out (${number})`,
    url: `https://example.com/pull/${number}`,
    author: 'demo-user',
    draft: false,
    ci: 'success',
    checks: { passed: 8, running: 0, waiting: 0, failed: 0 },
    labels: [],
    createdAt: new Date(Date.now() - 86_400_000).toISOString(),
    updatedAt: new Date(Date.now() - number * 1000).toISOString(),
    mergeStatus: 'mergeable',
    behind: false,
    allowedActions: [{ action: 'merge', primary: true }, { action: 'close' }],
    ...over,
  };
}

// An armed row with a comment pill: the widest status cell the one-line row
// draws, so the one that leaves the title the least.
const ARMED = {
  ci: 'pending',
  checks: { passed: 4, running: 2, waiting: 3, failed: 0 },
  mergeStatus: 'blocked',
  reviewComments: 4,
  unresolvedThreads: 1,
  autoMergeEnabled: true,
  autoMerge: {
    state: 'waiting',
    code: 'checks_pending',
    message: 'Auto-merge is waiting for checks to finish.',
  },
  allowedActions: [
    { action: 'merge' },
    { action: 'cancel_auto_merge' },
    { action: 'close' },
  ],
};

const PRS = [
  pr(1, NAME_34),
  pr(2, OTHER_34, ARMED),
  pr(3, 'demo/api'),
  pr(4, TOO_LONG),
];
const BOT_PRS = PRS.map((p) => ({
  ...p,
  author: 'renovate[bot]',
  kind: 'dependency',
}));
const RELEASE_PRS = PRS.map((p, i) => ({
  ...p,
  title: `chore(main): release 1.2.${i}`,
  kind: 'release',
}));
const ISSUES = [NAME_34, OTHER_34, 'demo/api', TOO_LONG].map((repo, i) => ({
  forge: 'forgejo',
  repo,
  number: i + 1,
  title: `Webhook deliveries time out under load (${i + 1})`,
  url: `https://example.com/issues/${i + 1}`,
  author: 'demo-user',
  labels: [],
  createdAt: new Date(Date.now() - 86_400_000).toISOString(),
  updatedAt: new Date(Date.now() - (i + 1) * 1000).toISOString(),
}));

// A stack four deep, all with the same long name.
const STACK = [1, 2, 3, 4].map((position) =>
  pr(position, NAME_34, {
    stack: { position, size: 4 },
    stackChildren: position < 4 ? [position + 1] : [],
    stackedOn:
      position > 1
        ? {
            number: position - 1,
            url: `https://example.com/pull/${position - 1}`,
          }
        : undefined,
  }),
);

const ROWS = '#pr-rows .row, #issue-rows .row';

const table = generated as { forges: Record<string, object> };
const VIEW_PAGES = {
  '/pull-requests.html': PullRequests,
  '/bots.html': Bots,
  '/releases.html': Releases,
  '/issues.html': Issues,
};

const realFetch = window.fetch;
let unstubbed: string[] = [];
let answer: unknown = {};

const json = (value: unknown, status = 200) =>
  new Response(JSON.stringify(value), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

// The logos are <img> elements, so no fetch stub sees them: Chromium is told to
// answer the image proxy itself. A logo takes room from the name, so measure
// with one.
type Paused = { requestId: string };
const session = () =>
  cdp() as unknown as {
    send: (method: string, params?: object) => Promise<unknown>;
    on: (event: string, handler: (params: Paused) => void) => void;
    off: (event: string, handler: (params: Paused) => void) => void;
  };
const image = ({ requestId }: Paused) => {
  void session().send('Fetch.fulfillRequest', {
    requestId,
    responseCode: 200,
    responseHeaders: [{ name: 'Content-Type', value: 'image/png' }],
    body: LOGO,
  });
};

function clearState() {
  for (const cookie of document.cookie.split(';')) {
    const name = cookie.split('=')[0].trim();
    // biome-ignore lint/suspicious/noDocumentCookie: clearing test state
    if (name) document.cookie = `${name}=; max-age=0; path=/`;
  }
  localStorage.clear();
  sessionStorage.clear();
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

beforeEach(() => {
  clearState();
  resetDashboardRead();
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
    const url = String(input instanceof Request ? input.url : input);
    const path = new URL(url, window.location.origin).pathname;
    if (path === '/api/v1/dashboard') return Promise.resolve(json(answer));
    if (path === '/api/v1/status')
      return Promise.resolve(json({ phase: 'ready', version: 'dev' }));
    // What the Releases page asks for beside its rows: nothing shipped yet.
    if (path === '/api/v1/releases')
      return Promise.resolve(json(releasesBody([])));
    if (path === '/api/v1/packages')
      return Promise.resolve(json({ packages: [], registryReleases: [] }));
    if (path === '/api/v1/settings/filter-state')
      return Promise.resolve(json({}));
    unstubbed.push(`${init?.method ?? 'GET'} ${path}`);
    return Promise.resolve(json({ error: 'not stubbed' }, 404));
  }) as typeof fetch;
});

afterEach(async () => {
  window.fetch = realFetch;
  vi.unstubAllGlobals();
  document.getElementById('root-font')?.remove();
  await cdp().send('Emulation.setEmulatedMedia', { features: [] });
  clearState();
  resetDashboardRead();
  resetForgeCapabilities();
  expect(unstubbed, 'requests with no stubbed answer').toEqual([]);
  unstubbed = [];
});

const all = (selector: string) => [
  ...document.querySelectorAll<HTMLElement>(selector),
];

async function open(
  width: number,
  {
    path = '/pull-requests.html',
    groupBy = '',
    stacked = false,
    mixed = false,
  }: {
    path?: keyof typeof VIEW_PAGES;
    groupBy?: string;
    stacked?: boolean;
    // Rows with and without a comment pill and an action, as a real list has.
    mixed?: boolean | 'bare';
  } = {},
) {
  await page.viewport(width, 900);
  const base =
    path === '/bots.html'
      ? BOT_PRS
      : path === '/releases.html'
        ? RELEASE_PRS
        : PRS;
  // A row with an empty comment or action column is a grid of its own, whose
  // repository column takes what that frees (#5126). These pin the list's own
  // column, so they fill both. The stack stays as it is.
  const filled = base.map((p, i) =>
    mixed && (mixed === 'bare' || i % 2)
      ? { ...p, allowedActions: [] }
      : { reviewComments: 2, unresolvedThreads: 1, ...p },
  );
  // The stack takes the view's author, kind and title from its first row. A
  // second repository keeps the Group rows by control on the page.
  const prs = stacked
    ? [
        ...STACK.map((p) => ({
          ...p,
          author: base[0].author,
          kind: (base[0] as { kind?: string }).kind,
          title: base[0].title.replace(/\d(?=\)?$)/, String(p.number)),
        })),
        { ...base[2], number: 5, url: 'https://example.com/pull/5' },
      ]
    : filled;
  const issues = path === '/issues.html' ? ISSUES : [];
  answer = {
    generatedAt: new Date().toISOString(),
    forges: [
      {
        forge: 'forgejo',
        reachable: true,
        repoCount: 1,
        capabilities: { ...table.forges.forgejo },
      },
    ],
    pullRequests: prs,
    issues: issues.map((i) => ({ milestone: null, ...i })),
    openIssueCount: issues.length,
    repos: prs.map((p) => ({
      forge: p.forge,
      fullName: p.repo,
      logoUrl: LOGO_URL,
    })),
    hiddenDrafts: 0,
  };
  await render(VIEW_PAGES[path] as typeof PullRequests);
  await expect
    .poll(() => all(ROWS).length, { timeout: 10_000 })
    .toBe(path === '/issues.html' ? issues.length : prs.length);
  if (groupBy) {
    await page
      .elementLocator(
        document.querySelector('#shared-group-select') as HTMLElement,
      )
      .selectOptions(groupBy);
    await expect.poll(() => all('.group-heading').length).toBeGreaterThan(0);
  }
  // A grouped list leaves the logo with the name to the heading (#5857), and a
  // stack's steps draw their number in the logo's place.
  await expect
    .poll(() => all('#pr-rows .repo-logo, #issue-rows .repo-logo').length)
    .toBe(groupBy ? 0 : stacked ? 1 : prs.length);
  await expect
    .poll(() =>
      all('img.repo-logo').every((i) => (i as HTMLImageElement).complete),
    )
    .toBe(true);
  await document.fonts.ready;
}

function measure() {
  return all(ROWS).map((row) => {
    // A list grouped by repo leaves the name to its heading (#5857).
    const name = (row.querySelector('.repo-name') ??
      document.createElement('span')) as HTMLElement;
    return {
      name: name.textContent ?? '',
      cut: name.scrollWidth > name.clientWidth,
      ellipsis: getComputedStyle(name).textOverflow,
      hover: name.getAttribute('title'),
      repo: (row.querySelector('.repo') as HTMLElement).getBoundingClientRect()
        .width,
      title: (
        row.querySelector('.title-cell') as HTMLElement
      ).getBoundingClientRect().width,
      overflow:
        document.documentElement.scrollWidth -
        document.documentElement.clientWidth,
    };
  });
}

const oneWidth = (rows: { repo: number }[]) =>
  new Set(rows.map((r) => Math.round(r.repo))).size;

// The view, how to open it, and the repo column's width at 1280px: what it
// was before it grew. A grouped list leaves the name to its heading but keeps
// the forge's mark in the cell, so the column holds its width and the grid
// does not move between a flat and a grouped list (#8382).
const VIEWS = [
  ['Pull requests', {}, 180],
  ['grouped by repository', { groupBy: 'repo' }, 180],
  ['Bots', { path: '/bots.html' }, 180],
  ['Releases', { path: '/releases.html' }, 180],
  ['Issues', { path: '/issues.html' }, 280],
  ['Issues grouped', { path: '/issues.html', groupBy: 'repo' }, 280],
] as const;

// The page column stops at 1400px (#6144), which leaves a pull request's repo
// column 12px to grow by and an issue's none, so a 34 character name is cut on
// any screen, with the full name on hover.
for (const [view, options, narrow] of VIEWS) {
  for (const width of [1920, 2560]) {
    // A grouped list leaves the name to the heading.
    if (!('groupBy' in options)) {
      test(`${view}: at ${width}px a 34 character repository name is cut, whole on hover`, async () => {
        await open(width, options);
        await expect
          .poll(() =>
            measure()
              .filter((r) => r.name.length === 34)
              .map((r) => ({ cut: r.cut, hover: r.hover })),
          )
          .toEqual([
            { cut: true, hover: NAME_34 },
            { cut: true, hover: OTHER_34 },
          ]);
        const rows = measure();
        expect(rows.map((r) => Math.round(r.repo))).toEqual(
          Array(4).fill(Math.max(narrow, 192)),
        );
        expect(rows[0].overflow).toBeLessThanOrEqual(0);
      });
    }
  }

  test(`${view}: at 1280px the repo column is ${narrow}px`, async () => {
    await open(1280, options);
    const rows = measure();
    expect(rows.map((r) => Math.round(r.repo))).toEqual(Array(4).fill(narrow));
  });
}

// A stack's rows show a step number before the repository name, and their
// titles still start at one x.
for (const [view, options] of VIEWS.slice(0, 4)) {
  for (const width of [1920, 2560]) {
    // A grouped list leaves the name to the heading.
    if (!('groupBy' in options)) {
      test(`${view}: stacked rows stay in line at ${width}px`, async () => {
        await open(width, { ...options, stacked: true });
        expect(all('#pr-rows .stack-member > .row')).toHaveLength(4);
        const lefts = all('#pr-rows .row .title-cell').map((c) =>
          Math.round(c.getBoundingClientRect().left),
        );
        expect(new Set(lefts).size).toBe(1);
        for (const r of measure())
          expect(r.title).toBeGreaterThanOrEqual(439.5);
      });
    }
  }
}

// The column starts to grow at a list width set in rem, with a floor in px so
// that a small text size doesn't start it while the title has no room to spare.
for (const [size, percent] of [
  ['12px', 75],
  ['13px', 81.25],
] as const) {
  test(`at 1280px and a ${size} root font the title is no narrower than 220px`, async () => {
    await open(1280);
    const style = document.createElement('style');
    style.id = 'root-font';
    style.textContent = `html { font-size: ${percent}% !important; }`;
    document.head.append(style);
    const rows = measure();
    expect(rows.find((r) => r.name === NAME_34)?.title).toBeGreaterThanOrEqual(
      220,
    );
    expect(Math.round(rows[0].repo)).toBe(180);
  });
}

test('at 1280px the title column is no narrower than 220px', async () => {
  await open(1280);
  const rows = measure();
  // The armed row's wider status cell takes from its own title (#4541), so
  // the plain rows carry this one.
  expect(rows.find((r) => r.name === NAME_34)?.title).toBeGreaterThanOrEqual(
    220,
  );
});

for (const width of [1280, 1600, 1920, 2560]) {
  test(`Issues at ${width}px: the columns line up and the title stays readable`, async () => {
    await open(width, { path: '/issues.html' });
    const rows = measure();
    expect(oneWidth(rows)).toBe(1);
    expect(rows[0].overflow).toBeLessThanOrEqual(0);
    // 560px is what the title had at 1280px, and it keeps at least that.
    for (const r of rows) expect(r.title).toBeGreaterThanOrEqual(559.5);
  });
}

// The page column is at its 1400px cap from about 1556px (#6144), so every
// width from there on draws the same list.
for (const width of [1280, 1503, 1600, 1601, 1664, 1700, 1800, 1920, 2560]) {
  test(`at ${width}px the columns line up and the title keeps its room`, async () => {
    await open(width);
    const rows = measure();
    expect(oneWidth(rows)).toBe(1);
    expect(rows[0].overflow).toBeLessThanOrEqual(0);
    // What the plain row's title had at each of these widths before the
    // column grew is 440px from 1600px up, and it keeps at least that.
    if (width >= 1600) expect(rows[0].title).toBeGreaterThanOrEqual(439.5);
    if (width >= 1600)
      for (const r of rows) expect(r.title).toBeGreaterThanOrEqual(200);
  });
}

for (const path of ['/pull-requests.html', '/issues.html'] as const) {
  test(`${path}: a name too long for the column ends in an ellipsis, with the full name on hover`, async () => {
    await open(1920, { path });
    await expect
      .poll(async () => measure().find((r) => r.name === TOO_LONG))
      .toMatchObject({ cut: true, ellipsis: 'ellipsis', hover: TOO_LONG });
  });

  for (const scheme of ['light', 'dark'] as const) {
    for (const width of [1280, 1920]) {
      test(`${path}: no axe violations in ${scheme} at ${width}px`, async () => {
        await cdp().send('Emulation.setEmulatedMedia', {
          features: [{ name: 'prefers-color-scheme', value: scheme }],
        });
        await open(width, { path });
        const results = await axe.run(document, { runOnly: AXE_TAGS });
        expect(results.violations).toEqual([]);
      });
    }
  }
}

// A row with an empty comment or action column is a grid of its own and took
// its repository column from the longest name in the list, so beside a row
// with both it started its title at another x and cut a name the other row
// showed whole (#470). Every row has the one column, cut at its edge.
for (const [view, options] of [
  ['Pull requests', {}],
  ['Bots', { path: '/bots.html' }],
  ['Releases', { path: '/releases.html' }],
] as const) {
  for (const [width, mixed] of [
    [1280, true],
    [1920, true],
    [1280, 'bare'],
    [1440, 'bare'],
    [1920, 'bare'],
  ] as const) {
    test(`${view}: ${mixed === 'bare' ? 'rows with no comments or action' : 'rows with different columns filled'} share one repo column at ${width}px`, async () => {
      await open(width, { ...options, mixed });
      // The observer in title-hover.ts writes the hover text after the draw.
      await expect
        .poll(() =>
          all('#pr-rows .row .repo-name')
            .filter(
              (name) =>
                name.scrollWidth > name.clientWidth &&
                name.getAttribute('title') !== name.textContent?.trim(),
            )
            .map((name) => name.textContent?.trim()),
        )
        .toEqual([]);
      const rows = all('#pr-rows .row').map((row) => {
        const box = (selector: string) =>
          (row.querySelector(selector) as HTMLElement).getBoundingClientRect();
        const name = row.querySelector('.repo-name') as HTMLElement;
        return {
          repo: Math.round(box('.repo').width),
          title: Math.round(box('.title-cell').left),
          cut: name.scrollWidth > name.clientWidth,
          gap: box('.repo').right - name.getBoundingClientRect().right,
          hover: name.getAttribute('title'),
          label: name.textContent?.trim(),
        };
      });
      expect(new Set(rows.map((r) => r.repo)).size).toBe(1);
      expect(new Set(rows.map((r) => r.title)).size).toBe(1);
      // A cut name runs to the column's edge, within a character's width, and
      // keeps its full name on hover.
      const cut = rows.filter((r) => r.cut);
      expect(cut.length).toBeGreaterThan(0);
      for (const r of cut) {
        expect(r.gap).toBeLessThanOrEqual(8);
        expect(r.hover).toBe(r.label);
      }
    });
  }
}
