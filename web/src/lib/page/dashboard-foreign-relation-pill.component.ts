import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { cdp, page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import {
  issueDetailsBody,
  pullRequestDetailsBody,
} from '../../../../tests/details-body-helper';
import generated from '../../../../tests/generated/forge-capabilities.json';
import { resetForgeCapabilities } from '../data/forges';
import { teachShippedForges } from '../data/forges-fixture';
import { dialogAxe } from '../dialogs/dialog-axe';
import Dashboard from './Dashboard.svelte';

// #4461: a relation pill in a dialog that points at an item in a repository
// the dashboard doesn't track is a link to the forge in a new tab, marked
// external. Clicking it leaves the dialog open. The real Dashboard is mounted
// over stand-in answers from /api/v1/dashboard and the details endpoints.
// Moved whole from tests/foreign-relation-pill.spec.ts (#5931).

const table = generated as { forges: Record<string, object> };
const realFetch = window.fetch;
let unstubbed: string[] = [];

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

const stamp = new Date().toISOString();
const REPO = 'alrayyes/forge-dashboard';
const OTHER = 'alrayyes/other';
const FORGE_URL = `https://example.com/${OTHER}`;

type Item = Record<string, unknown>;

const ticket = (number: number, over: Item = {}) => ({
  repo: REPO,
  number,
  url: `https://example.com/${REPO}/issues/${number}`,
  pageUrl: `/issues.html?issue=github/${REPO}/${number}`,
  tracked: true,
  ...over,
});
const foreignTicket = (number: number, over: Item = {}) =>
  ticket(number, {
    repo: OTHER,
    url: `${FORGE_URL}/issues/${number}`,
    pageUrl: `/issues.html?issue=github/${OTHER}/${number}`,
    tracked: false,
    ...over,
  });

const pullRequest = (over: Item = {}) => ({
  forge: 'github',
  repo: REPO,
  number: 1,
  title: 'Pull request 1',
  url: 'https://example.com/pull/1',
  author: 'ryankes',
  draft: false,
  ci: 'success',
  labels: [],
  createdAt: stamp,
  updatedAt: stamp,
  mergeStatus: 'mergeable',
  behind: false,
  kind: 'regular',
  closesIssues: [],
  ...over,
});

const issue = () => ({
  forge: 'github',
  repo: REPO,
  number: 1,
  title: 'Issue 1',
  url: 'https://example.com/issues/1',
  author: 'ryankes',
  labels: [{ name: 'enhancement' }],
  createdAt: stamp,
  updatedAt: stamp,
  linkedPullRequests: [],
});

const reference = (number: number, over: Item = {}) => ({
  forge: 'github',
  repo: OTHER,
  number,
  title: `Item ${number}`,
  url: `${FORGE_URL}/pull/${number}`,
  pageUrl: `/pull-requests.html?pr=github/${OTHER}/${number}`,
  kind: 'pullRequest',
  state: 'merged',
  direction: 'outgoing',
  relation: 'mentions',
  ...over,
});

const none = { count: 0, logins: [] };
const details = pullRequestDetailsBody({
  description: {
    text: 'The description.',
    format: 'markdown',
    truncated: false,
    edited: false,
    reactions: { thumbsUp: none, thumbsDown: none },
  },
  comments: [],
  commentCount: 0,
  commentsTruncated: false,
  releaseNotes: null,
  state: 'open',
});

interface Board {
  pullRequests?: unknown[];
  issues?: unknown[];
  references?: unknown[];
  issueState?: 'open' | 'closed';
}

// What a click on a link would have done. The browser opens a new tab unless
// the app prevented it, so record that and then stop the tab ourselves.
let clicks: { href: string; target: string; prevented: boolean }[] = [];
function recordClick(event: MouseEvent) {
  const link = (event.target as Element).closest('a');
  if (!link) return;
  clicks.push({
    href: link.href,
    target: link.target,
    prevented: event.defaultPrevented,
  });
  event.preventDefault();
}

let screen: Awaited<ReturnType<typeof render>> | undefined;

const dashboard = (board: Board) => ({
  generatedAt: stamp,
  forges: [
    {
      forge: 'github',
      reachable: true,
      repoCount: 1,
      capabilities: { ...table.forges.github },
    },
  ],
  repos: [],
  pullRequests: board.pullRequests ?? [],
  issues: board.issues ?? [],
  openIssueCount: board.issues?.length ?? 0,
  hiddenDrafts: 0,
  readIntervalSeconds: 30,
});

async function open(view: 'pulls' | 'issues', board: Board) {
  const answers: Record<string, unknown> = {
    '/api/v1/dashboard': dashboard(board),
    '/api/v1/pull-requests/details': details,
    '/api/v1/issues/details': issueDetailsBody({
      ...details,
      state: board.issueState ?? 'open',
      references: board.references ?? [],
    }),
    '/api/v1/status': { phase: 'ready', version: 'dev' },
    '/api/v1/settings/filter-state': {},
  };
  window.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
    const path = new URL(String(input), window.location.origin).pathname;
    if (path in answers) return Promise.resolve(json(answers[path]));
    unstubbed.push(`${init?.method ?? 'GET'} ${path}`);
    return Promise.resolve(json({ error: 'not stubbed' }, 404));
  }) as typeof fetch;
  screen = await render(Dashboard, { view });
}

const dialogs = () => [
  ...document.querySelectorAll<HTMLDialogElement>('dialog[open]'),
];
const named = (name: RegExp) => page.getByRole('dialog', { name });
const prDialog = () => named(/^Pull request details/);
const issueDialog = () => named(/^Issue details/);

const pills = (label: string) =>
  dialogs().flatMap((d) => [
    ...d.querySelectorAll<HTMLAnchorElement>(
      `[role="group"][aria-label="${label}"] .linked-pr`,
    ),
  ]);

async function pill(label: string) {
  await expect.poll(() => pills(label).length).toBeGreaterThan(0);
  return pills(label)[0];
}

const click = (el: Element) => page.elementLocator(el).click();

async function openFromRow(selector: string) {
  await expect
    .poll(() => document.querySelector(selector), { timeout: 5000 })
    .not.toBeNull();
  await click(document.querySelector(selector) as Element);
}

async function openPullRequest(pr: unknown, board: Board = {}) {
  await open('pulls', { pullRequests: [pr], ...board });
  await openFromRow('#pr-rows .row button.title');
  await expect.element(prDialog()).toBeVisible();
}

beforeEach(async () => {
  sessionStorage.clear();
  localStorage.clear();
  clicks = [];
  // The Related band starts closed (#5230).
  localStorage.setItem('related-band-open', 'true');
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
  window.addEventListener('click', recordClick);
  await page.viewport(1280, 900);
});

afterEach(async () => {
  window.removeEventListener('click', recordClick);
  // Before fetch is restored, so a late read can't reach the real server.
  await screen?.unmount();
  screen = undefined;
  window.fetch = realFetch;
  vi.unstubAllGlobals();
  sessionStorage.clear();
  localStorage.clear();
  resetForgeCapabilities();
  await cdp().send('Emulation.setEmulatedMedia', { features: [] });
  expect(unstubbed, 'requests with no stubbed answer').toEqual([]);
  unstubbed = [];
});

// Clicks the pill and says it would open the forge in a new tab.
async function expectOpensForge(el: HTMLAnchorElement, url: string) {
  clicks = [];
  await click(el);
  expect(clicks).toEqual([{ href: url, target: '_blank', prevented: false }]);
}

for (const [label, key, relation, name] of [
  [
    'Closes',
    'closesIssues',
    'closes',
    'Closes: alrayyes/other#7, opens on the forge in a new tab',
  ],
  [
    'Refs',
    'refsIssues',
    'refs',
    'Refs: alrayyes/other#7, does not close, opens on the forge in a new tab',
  ],
] as const) {
  test(`in a pull request dialog, a ${label} pill to an untracked repository links to the forge and leaves the dialog open`, async () => {
    await openPullRequest(
      pullRequest({ [key]: [foreignTicket(7, { relation })] }),
    );
    const link = await pill(label);

    expect(link.getAttribute('href')).toBe(`${FORGE_URL}/issues/7`);
    expect(link.getAttribute('target')).toBe('_blank');
    expect(link.getAttribute('rel')).toContain('noopener');
    await expect.element(page.elementLocator(link)).toHaveAccessibleName(name);
    await expectOpensForge(link, `${FORGE_URL}/issues/7`);

    await expect.element(prDialog()).toBeVisible();
    expect(issueDialog().elements()).toHaveLength(0);
  });
}

test('in a pull request dialog, a pill to a tracked repository still swaps the dialog for the issue', async () => {
  await openPullRequest(
    pullRequest({ closesIssues: [ticket(138), foreignTicket(7)] }),
  );
  const link = await pill('Closes');
  await expect
    .element(page.elementLocator(link))
    .toHaveAccessibleName('Closes: #138, opens the issue');
  expect(link.getAttribute('target')).not.toBe('_blank');

  await click(link);

  await expect.element(issueDialog()).toBeVisible();
  await expect.poll(() => prDialog().elements()).toHaveLength(0);
});

test('in an issue dialog, a pill to a pull request in an untracked repository links to the forge and leaves the dialog open', async () => {
  await open('issues', {
    issues: [issue()],
    references: [
      reference(9, { relation: 'mentions' }),
      reference(10, { relation: 'closes' }),
      reference(11, { relation: 'refs' }),
    ],
  });
  await openFromRow('#issue-rows .row button.title');
  await expect.element(issueDialog()).toBeVisible();
  const link = await pill('Mentions');

  expect(link.getAttribute('href')).toBe(`${FORGE_URL}/pull/9`);
  expect(link.getAttribute('target')).toBe('_blank');
  expect(link.getAttribute('rel')).toContain('noopener');
  await expect
    .element(page.elementLocator(link))
    .toHaveAccessibleName(
      'Mentions: PR alrayyes/other#9 · Merged, opens on the forge in a new tab',
    );
  await expectOpensForge(link, `${FORGE_URL}/pull/9`);

  await expect.element(issueDialog()).toBeVisible();
  expect(prDialog().elements()).toHaveLength(0);
  for (const [label, number] of [
    ['Closes', 10],
    ['Refs', 11],
  ] as const)
    expect((await pill(label)).getAttribute('href')).toBe(
      `${FORGE_URL}/pull/${number}`,
    );

  // contrastClean closes the dialog and draws it in the current scheme, so
  // each scheme opens it again.
  for (const value of ['light', 'dark']) {
    await cdp().send('Emulation.setEmulatedMedia', {
      features: [{ name: 'prefers-color-scheme', value }],
    });
    if (dialogs().length === 0)
      await openFromRow('#issue-rows .row button.title');
    await expect.element(issueDialog()).toBeVisible();
    await pill('Mentions');
    const [dialog] = dialogs();
    const axe = dialogAxe(() => dialog);
    expect(await axe.clean(), value).toEqual([]);
    expect(await axe.contrastClean(), value).toEqual([]);
  }
});

test('in an issue dialog, a closed issue opened from a pull request lists the foreign pull request that closed it as a forge link', async () => {
  await openPullRequest(pullRequest({ closesIssues: [ticket(4055)] }), {
    issueState: 'closed',
    references: [
      reference(3, { direction: 'incoming', relation: 'closes' }),
      reference(4, { direction: 'incoming', relation: 'mentions' }),
    ],
  });
  await click(await pill('Closes'));
  await expect.element(issueDialog()).toBeVisible();
  const link = await pill('Closed by');

  expect(link.getAttribute('target')).toBe('_blank');
  await expectOpensForge(link, `${FORGE_URL}/pull/3`);

  await expect.element(issueDialog()).toBeVisible();
  await expect.poll(() => prDialog().elements()).toHaveLength(0);
  expect((await pill('Mentioned by')).getAttribute('target')).toBe('_blank');
});

test('in an issue dialog, a pill to a pull request in a tracked repository keeps its page address', async () => {
  await open('issues', {
    issues: [issue()],
    references: [
      reference(9, {
        repo: REPO,
        url: `https://example.com/${REPO}/pull/9`,
        pageUrl: `/pull-requests.html?pr=github/${REPO}/9`,
      }),
    ],
  });
  await openFromRow('#issue-rows .row button.title');
  const link = await pill('Mentions');

  expect(link.getAttribute('target')).not.toBe('_blank');
  expect(link.getAttribute('href')).toBe(
    `/pull-requests.html?pr=github/${REPO}/9`,
  );
});
