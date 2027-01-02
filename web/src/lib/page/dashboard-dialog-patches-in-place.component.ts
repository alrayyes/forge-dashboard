import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import { dashboardBody } from '../../../../tests/dashboard-body-helper';
import { pullRequestDetailsBody } from '../../../../tests/details-body-helper';
import generated from '../../../../tests/generated/forge-capabilities.json';
import { resetDashboardRead } from '../data/dashboard-read.svelte.js';
import { detailsCache } from '../data/details-cache';
import { resetForgeCapabilities } from '../data/forges';
import { teachShippedForges } from '../data/forges-fixture';
import { dialogAxe } from '../dialogs/dialog-axe';
import Dashboard from './Dashboard.svelte';

// An open pull request dialog is patched, never rebuilt, while the board
// updates behind it (#4327): a change to some other item, a poll that changes
// nothing and a late answer for an item the dialog has left all leave the
// nodes the reader is looking at alone. The probe stamps every element in the
// dialog and counts the stamped ones that leave the document. The real
// Dashboard is mounted over a stand-in server, with the app's styles. Moved
// from tests/dialog-patches-in-place.spec.ts (#5931), which keeps the state
// change of the open item.

const table = generated as { forges: Record<string, object> };
// Fixed, so an item built again for a later poll is the same item.
const NOW = Date.now();
const ago = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString();
const REPO = 'alrayyes/forge-dashboard';
const LIVE_READ_MS = 600;

const pullRequest = (number: number, over: Record<string, unknown> = {}) => ({
  forge: 'github',
  repo: REPO,
  number,
  title: `Pull request ${number}`,
  url: `https://example.com/pull/${number}`,
  author: 'ryankes',
  draft: false,
  ci: 'success',
  labels: [],
  createdAt: ago(60),
  updatedAt: ago(5),
  mergeStatus: 'mergeable',
  behind: false,
  kind: 'regular',
  // So the dialog has a footer to keep in place.
  allowedActions: [{ action: 'merge' }],
  closesIssues: [
    {
      repo: REPO,
      number: 138,
      url: `https://example.com/${REPO}/issues/138`,
      pageUrl: `/issues.html?issue=github/${REPO}/138`,
      tracked: true,
    },
  ],
  ...over,
});

const noReactions = {
  thumbsUp: { count: 0, logins: [] },
  thumbsDown: { count: 0, logins: [] },
};
const details = (text: string) =>
  pullRequestDetailsBody({
    description: {
      text,
      format: 'markdown',
      truncated: false,
      edited: false,
      reactions: noReactions,
    },
    comments: [],
    commentCount: 0,
    commentsTruncated: false,
    releaseNotes: null,
    state: 'open',
  });

const realFetch = window.fetch;
const realAddress = window.location.href;
const json = (value: unknown, status = 200) =>
  new Response(JSON.stringify(value), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

// The board is read fresh by every poll, so a test changes it by assigning.
const server = {
  pullRequests: [] as unknown[],
  reads: 0,
  details: (_kind: string, _number: number): unknown => ({}),
};
let unstubbed: string[] = [];

async function answer(url: URL): Promise<Response> {
  const path = url.pathname;
  if (path === '/api/v1/dashboard' || path === '/api/v1/dashboard/refresh') {
    server.reads++;
    return json(
      dashboardBody({
        generatedAt: new Date().toISOString(),
        readIntervalSeconds: 1,
        forges: [
          {
            forge: 'github',
            reachable: true,
            repoCount: 1,
            capabilities: { ...table.forges.github },
          },
        ],
        pullRequests: server.pullRequests,
        issues: [],
      }),
    );
  }
  if (path === '/api/v1/status')
    return json({ phase: 'ready', version: 'dev' });
  if (path === '/api/v1/settings/filter-state') return json({});
  if (
    path === '/api/v1/pull-requests/details' ||
    path === '/api/v1/issues/details'
  ) {
    const kind = path === '/api/v1/pull-requests/details' ? 'pr' : 'issue';
    // The kept copy answers at once; the live read is the slow one, as it is
    // on a real forge (#7975).
    if (url.searchParams.get('cached') !== 'true')
      await new Promise((resolve) => setTimeout(resolve, LIVE_READ_MS));
    return json(
      await server.details(kind, Number(url.searchParams.get('number'))),
    );
  }
  unstubbed.push(path);
  return json({ error: 'not stubbed' }, 404);
}

function clearState() {
  for (const cookie of document.cookie.split(';')) {
    const name = cookie.split('=')[0].trim();
    // biome-ignore lint/suspicious/noDocumentCookie: clearing test state
    if (name) document.cookie = `${name}=; max-age=0; path=/`;
  }
  localStorage.clear();
  sessionStorage.clear();
}

const modal = () => document.querySelector('dialog[open]') as HTMLDialogElement;
const axeFor = dialogAxe(modal);

beforeEach(async () => {
  await page.viewport(1280, 720);
  clearState();
  // As the e2e fixtures do: the related band starts open (#5230).
  localStorage.setItem('related-band-open', 'true');
  resetDashboardRead();
  detailsCache.clear();
  teachShippedForges();
  Object.assign(server, {
    pullRequests: [pullRequest(1)],
    reads: 0,
    details: () => details('The description.'),
  });
  // No live stream, so the page polls on the one-second schedule.
  vi.stubGlobal(
    'EventSource',
    class {
      addEventListener() {}
      removeEventListener() {}
      close() {}
    },
  );
  window.fetch = ((input: RequestInfo | URL) => {
    const url = String(input instanceof Request ? input.url : input);
    return answer(new URL(url, window.location.origin));
  }) as typeof fetch;
});

afterEach(() => {
  observer?.disconnect();
  axeFor.reset();
  window.fetch = realFetch;
  window.history.replaceState(window.history.state, '', realAddress);
  vi.unstubAllGlobals();
  detailsCache.clear();
  resetDashboardRead();
  resetForgeCapabilities();
  clearState();
  const asked = unstubbed;
  unstubbed = [];
  expect(asked, 'paths the stand-in server has no answer for').toEqual([]);
});

const dialog = () =>
  page.getByRole('dialog', { name: /^Pull request details/ });

let observer: MutationObserver | undefined;
let removed: string[] = [];

// Records the stamped elements that left the document with this node.
function note(node: Node) {
  if (!(node instanceof Element)) return;
  for (const el of [node, ...node.querySelectorAll('*')])
    if (el.hasAttribute('data-probe') && !el.isConnected)
      removed.push(
        `${el.tagName.toLowerCase()}.${String(el.getAttribute('class') ?? '').split(' ')[0]}`,
      );
}

// Stamps every element inside the open dialog and starts counting the stamped
// ones that are removed.
function watch() {
  const open = modal();
  removed = [];
  let n = 0;
  for (const el of open.querySelectorAll('*'))
    el.setAttribute('data-probe', String(n++));
  open.setAttribute('data-probe', 'dialog');
  observer = new MutationObserver((records) => {
    for (const r of records) for (const node of r.removedNodes) note(node);
  });
  observer.observe(document.body, { childList: true, subtree: true });
}

// Two more polls, so a change has landed for certain.
async function settle() {
  const before = server.reads;
  await expect
    .poll(() => server.reads, { timeout: 8000 })
    .toBeGreaterThanOrEqual(before + 2);
  await new Promise((resolve) => setTimeout(resolve, 300));
}

const footerNames = () =>
  [
    ...modal().querySelectorAll(
      '.details-footer button, .details-footer input',
    ),
  ].map(
    (b) =>
      b.getAttribute('aria-label') ??
      b.textContent?.trim() ??
      b.getAttribute('id') ??
      '',
  );

async function openFirst() {
  await render(Dashboard, { view: 'pulls' });
  await page
    .getByRole('button', { name: /Pull request 1\b/ })
    .first()
    .click();
}

// The dialog draws the copy the server kept first, with a note that the live
// render removes. Stamping before the note goes would count that removal.
async function openSettled() {
  await openFirst();
  await expect.element(dialog()).toBeVisible();
  await expect.element(dialog().getByText('The description.')).toBeVisible();
  await expect
    .element(dialog().getByTestId('details-kept'))
    .not.toBeInTheDocument();
  watch();
}

test('a change to another item leaves the open dialog alone', async () => {
  server.pullRequests = [pullRequest(1), pullRequest(2)];
  await openSettled();
  const names = footerNames();
  expect(names.length).toBeGreaterThan(0);

  server.pullRequests = [
    pullRequest(1),
    pullRequest(2, { ci: 'failure', updatedAt: ago(1) }),
  ];
  await settle();

  expect(removed).toEqual([]);
  expect(footerNames()).toEqual(names);
  expect(await axeFor.clean()).toEqual([]);
  expect(await axeFor.contrastClean()).toEqual([]);
});

test('a poll that changes nothing leaves the open dialog alone', async () => {
  await openSettled();

  await settle();

  expect(removed).toEqual([]);
});

test('a late answer for an item the dialog has left is ignored', async () => {
  let release: (value: unknown) => void = () => {};
  const late = new Promise((resolve) => {
    release = resolve;
  });
  let asked = 0;
  server.details = (kind, number) => {
    if (kind !== 'pr' || number !== 1)
      return details(`Description of ${kind} ${number}.`);
    asked++;
    return late;
  };
  await openFirst();
  // The kept read and the live one are both held. The live one goes out after
  // the kept one has been given up on: leave the item only once it has.
  await expect.poll(() => asked, { timeout: 8000 }).toBe(2);
  await dialog().getByRole('link', { name: /#138/ }).click();
  const issue = page.getByRole('dialog', { name: /^Issue details/ });
  await expect
    .element(issue.getByText('Description of issue 138.'))
    .toBeVisible();

  // Seen at any moment counts: the issue's own live read would paint over a
  // stale answer and hide it from a check made afterwards.
  let shown = false;
  observer = new MutationObserver(() => {
    shown ||= !!document.body.textContent?.includes('Stale pull request text.');
  });
  observer.observe(document.body, {
    childList: true,
    subtree: true,
    characterData: true,
  });
  release(details('Stale pull request text.'));
  await new Promise((resolve) => setTimeout(resolve, 1000));

  expect(shown).toBe(false);
  await expect
    .element(issue.getByText('Description of issue 138.'))
    .toBeVisible();
});
