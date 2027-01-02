import axe from 'axe-core';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { cdp, commands, page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import { dashboardBody } from '../../../../tests/dashboard-body-helper';
import { pullRequestDetailsBody } from '../../../../tests/details-body-helper';
import generated from '../../../../tests/generated/forge-capabilities.json';
import { resetDashboardRead } from '../data/dashboard-read.svelte.js';
import { detailsCache, PREFETCH_DWELL_MS } from '../data/details-cache';
import { resetForgeCapabilities } from '../data/forges';
import { teachShippedForges } from '../data/forges-fixture';
import { AXE_TAGS, dialogAxe } from '../dialogs/dialog-axe';
import Dashboard from './Dashboard.svelte';

// Dialogs chained through their pills (pull request, issue, pull request, or
// the other way round) swap in one dialog at a time. Closing the last one must
// give focus back to the control that opened the first, not to the Title box,
// which opens its suggestion list on a phone (#4351). The real Dashboard is
// mounted over a stand-in server, with the app's styles. Moved whole from
// tests/dialog-chain-close-focus.spec.ts (#5931).

const table = generated as { forges: Record<string, object> };
const health = () => ({
  forge: 'github',
  reachable: true,
  repoCount: 1,
  capabilities: { ...table.forges.github },
});

const NOW = new Date();
const ago = (minutes: number) =>
  new Date(NOW.getTime() - minutes * 60_000).toISOString();
const REPO = 'alrayyes/forge-dashboard';
const none = { passed: 0, running: 0, waiting: 0, failed: 0 };

const closing = (number: number) => ({
  repo: REPO,
  number,
  url: `https://example.com/issues/${number}`,
  pageUrl: `/issues.html?issue=github/${REPO}/${number}`,
});
const linked = (number: number) => ({
  forge: 'github',
  repo: REPO,
  number,
  draft: false,
  pageUrl: `/pull-requests.html?pr=github/${REPO}/${number}`,
  ci: 'success',
  checks: { ...none, passed: 3 },
  awaitingWorkflowApproval: false,
  runAwaitingApproval: 'not_waiting',
});

const pullRequest = (
  number: number,
  closesIssues: unknown[] = [],
  author = 'ryankes',
  mentionsIssues: unknown[] = [],
) => ({
  forge: 'github',
  repo: REPO,
  number,
  title: `Pull request ${number}`,
  url: `https://github.com/${REPO}/pull/${number}`,
  author,
  draft: false,
  ci: 'success',
  labels: [],
  createdAt: ago(60),
  updatedAt: ago(5),
  mergeStatus: 'mergeable',
  behind: false,
  kind: 'regular',
  closesIssues,
  mentionsIssues,
});
const issue = (number: number, linkedPullRequests: unknown[] = []) => ({
  forge: 'github',
  repo: REPO,
  number,
  title: `Issue ${number}`,
  url: `https://github.com/${REPO}/issues/${number}`,
  author: 'ryankes',
  labels: [],
  createdAt: ago(60),
  updatedAt: ago(5),
  linkedPullRequests,
  referencedByPullRequests: [],
  shippedIn: [],
});

const reactions = {
  thumbsUp: { count: 0, logins: [] },
  thumbsDown: { count: 0, logins: [] },
};
const details = pullRequestDetailsBody({
  description: {
    text: 'The text.',
    format: 'markdown',
    truncated: false,
    edited: false,
    reactions,
  },
  comments: [],
  commentCount: 0,
  commentsTruncated: false,
  releaseNotes: null,
});

// Pull request 1 closes issue 5, which pull request 2 closes. Issue 5 also
// links pull request 9, which the board does not hold. Issue 6 is the second
// issue row, so the Title box is drawn on the Issues page too.
const board = () => ({
  forges: [health()],
  pullRequests: [
    pullRequest(1, [closing(5)], 'someone-else'),
    // Pull request 2 mentions pull request 3, which the forge's mention
    // list marks untracked: only open issues are tracked there.
    pullRequest(2, [closing(5)], 'ryankes', [
      { ...closing(3), tracked: false },
    ]),
    pullRequest(3, [closing(6)]),
  ],
  issues: [issue(5, [linked(1), linked(2), linked(9)]), issue(6, [linked(3)])],
});

const outgoingToIssue = (number: number) => ({
  forge: 'github',
  repo: REPO,
  number,
  title: `Item ${number}`,
  url: `https://github.com/${REPO}/issues/${number}`,
  pageUrl: `/issues.html?issue=github/${REPO}/${number}`,
  kind: 'issue',
  state: 'open',
  direction: 'outgoing',
  relation: 'refs',
});

const realFetch = window.fetch;
const realAddress = window.location.href;

const json = (value: unknown, status = 200) =>
  new Response(JSON.stringify(value), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

// A stream that is open at once, so a test can send the page a snapshot.
let sources: FakeSource[] = [];
class FakeSource {
  static CONNECTING = 0;
  static OPEN = 1;
  static CLOSED = 2;
  readyState = 1;
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(public url: string) {
    sources.push(this);
    queueMicrotask(() => this.onopen?.());
  }
  addEventListener() {}
  removeEventListener() {}
  close() {}
}

async function pushStream(snapshot: object) {
  await expect.poll(() => sources.at(-1)?.onmessage).toBeTruthy();
  sources.at(-1)?.onmessage?.({ data: JSON.stringify(snapshot) });
}

// What the lookup of a number the board lacks (includeDrafts) answers.
let lookup: () => Response | Promise<Response>;
let unstubbed: string[] = [];

function answer(url: URL): Response | Promise<Response> {
  const path = url.pathname;
  if (path === '/api/v1/dashboard' || path === '/api/v1/dashboard/refresh')
    return url.searchParams.get('includeDrafts') === 'true'
      ? lookup()
      : json(dashboardBody(board()));
  if (path === '/api/v1/dashboard/stream/watch')
    return new Response(null, { status: 204 });
  if (path === '/api/v1/status')
    return json({ phase: 'ready', version: 'dev' });
  if (path === '/api/v1/settings/filter-state') return json({});
  if (
    path === '/api/v1/pull-requests/details' ||
    path === '/api/v1/issues/details'
  ) {
    const pulls = path === '/api/v1/pull-requests/details';
    return json({
      ...details,
      description: {
        ...details.description,
        text: pulls ? 'Related to #5.' : 'See #3 and #6.',
      },
      state: 'open',
      // Issue 5 refers to issue 6: an outgoing pill in its dialog.
      ...(!pulls && url.searchParams.get('number') === '5'
        ? { references: [outgoingToIssue(6)] }
        : {}),
    });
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

beforeEach(() => {
  clearState();
  // As the e2e fixtures do: the related band starts closed (#5230).
  localStorage.setItem('related-band-open', 'true');
  resetDashboardRead();
  detailsCache.clear();
  teachShippedForges();
  sources = [];
  lookup = () => json(dashboardBody(board()));
  vi.stubGlobal('EventSource', FakeSource);
  window.fetch = ((input: RequestInfo | URL) => {
    const url = String(input instanceof Request ? input.url : input);
    return Promise.resolve(answer(new URL(url, window.location.origin)));
  }) as typeof fetch;
});

afterEach(async () => {
  // Closing hands focus back to a row's title, which starts a prefetch. Let it
  // fire while the stub is still in place.
  modal()?.close();
  await new Promise((r) => setTimeout(r, PREFETCH_DWELL_MS + 50));
  axeFor.reset();
  window.fetch = realFetch;
  history.replaceState(history.state, '', realAddress);
  await cdp().send('Emulation.setEmulatedMedia', { features: [] });
  vi.unstubAllGlobals();
  clearState();
  resetForgeCapabilities();
  expect(unstubbed, 'requests with no stubbed answer').toEqual([]);
  unstubbed = [];
});

type List = 'pr-rows' | 'issue-rows';
const rows = (list: List) => [
  ...document.querySelectorAll<HTMLElement>(`#${list} .row`),
];
// Row titles end in their number, so a plain "includes" is enough here.
const row = (list: List, words: string) =>
  rows(list).find((r) => r.textContent?.includes(words));
const rowTitle = (list: List, words: string) => () =>
  row(list, words)?.querySelector<HTMLElement>('button.title');
const rowPill = (list: List, words: string, pill: string) => () =>
  row(list, words)?.querySelector<HTMLElement>(pill);
// The first one drawn: a dialog also holds hidden copies for other widths.
const inDialog =
  (selector: string, words = '') =>
  () =>
    [...(modal()?.querySelectorAll<HTMLElement>(selector) ?? [])].find(
      (el) => el.checkVisibility() && el.textContent?.includes(words),
    );

async function click(find: () => HTMLElement | null | undefined) {
  await expect.poll(find).toBeTruthy();
  await userEvent.click(find() as HTMLElement);
}

const prDialog = () =>
  page.getByRole('dialog', { name: /^Pull request details/ });
const issueDialog = () => page.getByRole('dialog', { name: /^Issue details/ });
const shows = async (dialog: typeof prDialog, words: string) => {
  await expect.element(dialog()).toBeVisible();
  await expect.poll(() => modal()?.textContent).toContain(words);
};
const showsPr = (words = '') => shows(prDialog, words);
const showsIssue = (words = '') => shows(issueDialog, words);
const reference = (dialog: ReturnType<typeof prDialog>, name: string) =>
  userEvent.click(dialog.getByRole('link', { name, exact: true }));

// Closing a dialog takes the browser two steps: it drops `open` and hands
// focus back to whatever had it before, then it fires `close`, where the
// dashboard moves focus to its own target. So wait for no open dialog and then
// for a turn of the event loop (#4351 review). The pointer is parked first: a
// reaction list it opened would take the Escape (#7557).
async function closeAndSettle() {
  await commands.parkPointer();
  await userEvent.keyboard('{Escape}');
  await expect.poll(() => modal()).toBeNull();
  await new Promise((r) => setTimeout(r, 0));
}

async function focused(find: () => HTMLElement | null | undefined) {
  await expect.poll(find).toBeTruthy();
  await expect.poll(() => document.activeElement).toBe(find());
}

// The Title box opens its suggestion list when it takes focus, and a datalist
// has no DOM to look at, so "the list is closed" is "the box never took focus".
function expectTitleBoxUntouched() {
  const box = document.getElementById('title-filter') as HTMLInputElement;
  expect({
    focused: document.activeElement === box,
    value: box.value,
  }).toEqual({ focused: false, value: '' });
}

const byId = (id: string) => () => document.getElementById(id);

async function draw(view: 'pulls' | 'issues', expected?: number) {
  const list = view === 'pulls' ? 'pr-rows' : 'issue-rows';
  await render(Dashboard, { view });
  await expect
    .poll(() => rows(list).length)
    .toBe(expected ?? (view === 'pulls' ? 3 : 2));
}

function addressTo(number: number) {
  const url = new URL(window.location.href);
  url.searchParams.set('pr', `github/${REPO}/${number}`);
  history.replaceState(history.state, '', url);
}

const pageAxe = async () =>
  (
    await axe.run(document.body, {
      runOnly: AXE_TAGS,
    })
  ).violations.map((v) => `${v.id}: ${v.help}`);

const scheme = (value: 'light' | 'dark') =>
  cdp().send('Emulation.setEmulatedMedia', {
    features: [{ name: 'prefers-color-scheme', value }],
  });

for (const width of [1280, 390]) {
  describe(`at ${width}px`, () => {
    beforeEach(async () => {
      await page.viewport(width, 844);
    });

    test('pull request, issue, pull request: closing returns to the first pull request', async () => {
      await draw('pulls');
      const first = rowTitle('pr-rows', 'Pull request 1');
      await click(first);
      await click(inDialog('.closing-issue'));
      await showsIssue();
      await click(inDialog('.linked-pr', '#2'));
      await showsPr();
      await showsPr('Pull request 2');

      await closeAndSettle();

      await focused(first);
      expectTitleBoxUntouched();
    });

    test('issue, pull request, issue: closing returns to where the first swap sent it, the row pill', async () => {
      await draw('issues');
      await click(rowTitle('issue-rows', 'Issue 5'));
      await click(inDialog('.linked-pr', '#1'));
      await showsPr();
      await click(inDialog('.closing-issue'));
      await showsIssue();

      await closeAndSettle();

      // The same place the single swap to the pull request returns to.
      await focused(rowPill('issue-rows', 'Issue 5', '.linked-pr'));
      expectTitleBoxUntouched();
    });

    test('a #5 in the text, then a pill: closing returns to the first pull request', async () => {
      await draw('pulls');
      const first = rowTitle('pr-rows', 'Pull request 3');
      await click(first);
      await reference(prDialog(), '#5');
      await showsIssue();
      await click(inDialog('.linked-pr', '#2'));
      await showsPr('Pull request 2');

      await closeAndSettle();

      await focused(first);
      expectTitleBoxUntouched();
    });

    test('two pull requests closing one issue: closing returns to the one that was opened last (#5228)', async () => {
      await draw('pulls');
      const first = rowTitle('pr-rows', 'Pull request 1');
      const second = rowTitle('pr-rows', 'Pull request 2');
      await click(first);
      await showsPr('Pull request 1');
      await closeAndSettle();
      await click(second);
      await showsPr('Pull request 2');
      await click(inDialog('.closing-issue'));
      await showsIssue();

      await closeAndSettle();

      await focused(second);
      expectTitleBoxUntouched();
    });

    test('the same with the two swapped: closing returns to the one opened last (#5228)', async () => {
      await draw('pulls');
      const first = rowTitle('pr-rows', 'Pull request 1');
      const second = rowTitle('pr-rows', 'Pull request 2');
      await click(second);
      await showsPr('Pull request 2');
      await closeAndSettle();
      await click(first);
      await showsPr('Pull request 1');
      await click(inDialog('.closing-issue'));
      await showsIssue();

      await closeAndSettle();

      await focused(first);
      expectTitleBoxUntouched();
    });

    test('a row pill, its issue, then a pull request pill: closing returns to the row pill', async () => {
      await draw('pulls');
      const pill = rowPill('pr-rows', 'Pull request 2', '.closing-issue');
      await click(pill);
      await showsIssue();
      await click(inDialog('.linked-pr', '#1'));
      await showsPr('Pull request 1');

      await closeAndSettle();

      await focused(pill);
      expectTitleBoxUntouched();
    });

    test('a pull request opened from its address, its row filtered out: closing moves focus off the Title box on a phone', async () => {
      const saved = encodeURIComponent(
        JSON.stringify({
          rev: 2_000_000_000,
          shared: { author: 'github:ryankes' },
        }),
      );
      // biome-ignore lint/suspicious/noDocumentCookie: the saved filter
      document.cookie = `forge-board-filters=${saved}; path=/`;
      addressTo(1);
      await draw('pulls', 2);
      await showsPr();
      await click(inDialog('.closing-issue'));
      await showsIssue();

      await closeAndSettle();

      if (width === 390) {
        expectTitleBoxUntouched();
        await focused(byId('filters-button'));
      } else {
        await focused(byId('title-filter'));
      }
    });

    test('a #N to a pull request from a chained issue: closing returns to the first pull request', async () => {
      await draw('pulls');
      const first = rowTitle('pr-rows', 'Pull request 1');
      await click(first);
      await click(inDialog('.closing-issue'));
      await showsIssue();
      await reference(issueDialog(), '#3');
      await showsPr('Pull request 3');

      await closeAndSettle();

      await focused(first);
      expectTitleBoxUntouched();
    });

    test('a #N to an issue from a chained issue: closing returns to the first pull request', async () => {
      await draw('pulls');
      const first = rowTitle('pr-rows', 'Pull request 3');
      await click(first);
      await reference(prDialog(), '#5');
      await showsIssue('Issue 5');
      await reference(issueDialog(), '#6');
      await showsIssue('Issue 6');

      await closeAndSettle();

      await focused(first);
      expectTitleBoxUntouched();
    });

    test('an outgoing pill to an issue, mid-chain: closing returns to the first pull request', async () => {
      await draw('pulls');
      const first = rowTitle('pr-rows', 'Pull request 1');
      await click(first);
      await click(inDialog('.closing-issue'));
      await showsIssue('Issue 5');
      await click(inDialog('.related-band .linked-pr', '#6'));
      await showsIssue('Issue 6');

      await closeAndSettle();

      await focused(first);
      expectTitleBoxUntouched();
    });

    test('a pull request the board does not hold, opened from its address, then its issue: closing moves focus off the Title box on a phone', async () => {
      // Only the lookup (includeHidden) knows pull request 9.
      lookup = () =>
        json(
          dashboardBody({
            generatedAt: new Date().toISOString(),
            forges: [health()],
            pullRequests: [pullRequest(9, [closing(5)])],
            issues: [issue(5)],
          }),
        );
      addressTo(9);
      await draw('pulls');
      await showsPr('Pull request 9');
      await click(inDialog('.closing-issue'));
      await showsIssue();

      await closeAndSettle();

      if (width === 390) {
        expectTitleBoxUntouched();
        await focused(byId('filters-button'));
      } else {
        await focused(byId('title-filter'));
      }
    });

    test('an opener row a refresh removed, one row left and no filter: closing lands in the filter bar (#4464)', async () => {
      await draw('issues');
      await click(rowTitle('issue-rows', 'Issue 5'));
      await click(inDialog('.related-band .linked-pr', '#6'));
      await showsIssue('Issue 6');

      // The row the dialog opened from is gone, so nothing the pop-up remembers
      // is drawn. The filter bar is, over one row too (#6171).
      await pushStream(
        dashboardBody({
          generatedAt: new Date().toISOString(),
          forges: [health()],
          pullRequests: [pullRequest(3, [closing(6)])],
          issues: [issue(6, [linked(3)])],
        }),
      );
      await expect.poll(() => rows('issue-rows').length).toBe(1);
      await expect
        .poll(() => document.querySelector('.filter-bar')?.checkVisibility())
        .toBe(true);

      await closeAndSettle();

      // Not the Title box on a phone, where it would open its suggestions.
      await focused(byId(width === 390 ? 'filters-button' : 'title-filter'));
      for (const colorScheme of ['light', 'dark'] as const) {
        await scheme(colorScheme);
        expect(await pageAxe(), colorScheme).toEqual([]);
      }
    });

    test('the same on the pull requests page: one row left, no filter, closing lands in the filter bar (#4464)', async () => {
      await draw('pulls');
      await click(rowTitle('pr-rows', 'Pull request 1'));
      await click(inDialog('.closing-issue'));
      await showsIssue('Issue 5');

      await pushStream(
        dashboardBody({
          generatedAt: new Date().toISOString(),
          forges: [health()],
          pullRequests: [pullRequest(3, [closing(6)])],
          issues: [issue(6, [linked(3)])],
        }),
      );
      await expect.poll(() => rows('pr-rows').length).toBe(1);
      await expect
        .poll(() => document.querySelector('.filter-bar')?.checkVisibility())
        .toBe(true);

      await closeAndSettle();

      // Not the Title box on a phone, where it would open its suggestions.
      await focused(byId(width === 390 ? 'filters-button' : 'title-filter'));
    });

    test('a read-only pull request opened from a row pill after a chain ended swaps back to that pill', async () => {
      await draw('issues');
      await click(rowTitle('issue-rows', 'Issue 5'));
      await click(inDialog('.linked-pr', '#1'));
      await showsPr();
      await click(inDialog('.closing-issue'));
      await showsIssue();
      await closeAndSettle();

      // The first chain is over. A pill on another row opens a pull request
      // the Issues page can only show read only; its own swap is a new one.
      const pill = rowPill('issue-rows', 'Issue 6', '.linked-pr');
      await click(pill);
      await showsPr('Pull request 3');
      await click(inDialog('.closing-issue'));
      await showsIssue('Issue 6');
      await closeAndSettle();

      await focused(pill);
    });

    test('a single swap from the control a chain ended on returns where a fresh page does', async () => {
      // The chain is cleared when the next dialog opens, not when its last one
      // closes, so it can outlive its close. A swap from the very control it
      // ended on must not behave differently for that: both runs below end on
      // the row pill, as a page that never had a chain does.
      const pill = () => rowPill('issue-rows', 'Issue 5', '.linked-pr');
      const swapOnce = async () => {
        await click(pill());
        await showsPr();
        await click(inDialog('.closing-issue'));
        await showsIssue();
        await closeAndSettle();
        await focused(pill());
        expectTitleBoxUntouched();
      };
      await draw('issues');
      await swapOnce();

      // A chain of two swaps that ends on the same pill, then the single swap.
      await click(rowTitle('issue-rows', 'Issue 5'));
      await click(inDialog('.linked-pr', '#1'));
      await showsPr();
      await click(inDialog('.closing-issue'));
      await showsIssue();
      await closeAndSettle();
      await focused(pill());
      await swapOnce();
    });

    test('a mention pill for a pull request the board holds, mid-chain: closing returns to the first pull request', async () => {
      await draw('pulls');
      const first = rowTitle('pr-rows', 'Pull request 1');
      await click(first);
      await click(inDialog('.closing-issue'));
      await showsIssue();
      await click(inDialog('.linked-pr', '#2'));
      await showsPr('Pull request 2');

      await click(inDialog('.mention-pill'));
      await showsPr('Pull request 3');

      await closeAndSettle();

      await focused(first);
      expectTitleBoxUntouched();
    });

    test('a chain that ended leaves nothing behind for the next swap', async () => {
      await draw('pulls');
      const first = rowTitle('pr-rows', 'Pull request 1');
      await click(first);
      await click(inDialog('.closing-issue'));
      await click(inDialog('.linked-pr', '#2'));
      await showsPr('Pull request 2');
      await closeAndSettle();
      await focused(first);

      // A new dialog from another row swaps once: it returns to its own row.
      const other = rowTitle('pr-rows', 'Pull request 2');
      await click(other);
      await click(inDialog('.closing-issue'));
      await showsIssue();
      await closeAndSettle();

      await focused(other);
    });

    test('a chain ended by a pull request the board does not hold leaves nothing behind', async () => {
      // Pull request 1, its issue, then a pill for a pull request the board
      // does not hold: a pop-up stays up for it (#4477), and closing it
      // ends the chain.
      await draw('pulls');
      await click(rowTitle('pr-rows', 'Pull request 1'));
      await click(inDialog('.closing-issue'));
      await showsIssue();
      await click(inDialog('.linked-pr', '#9'));
      await expect
        .poll(() => document.querySelectorAll('dialog[open]').length)
        .toBe(1);
      await closeAndSettle();
      await expect.poll(() => modal()).toBeNull();

      const third = rowTitle('pr-rows', 'Pull request 3');
      await click(third);
      await click(inDialog('.closing-issue'));
      await showsIssue();
      await closeAndSettle();

      await focused(third);
    });

    test('a lookup still pending when another dialog opens does not steer that dialog', async () => {
      // The answer is held until the reader has opened another dialog.
      let release = () => {};
      let asked = false;
      lookup = () =>
        new Promise<Response>((resolve) => {
          asked = true;
          release = () => resolve(json(dashboardBody(board())));
        });
      await draw('issues');
      await click(rowTitle('issue-rows', 'Issue 5'));
      await click(inDialog('.linked-pr', '#9'));
      await expect.poll(() => modal()).toBeNull();
      await expect.poll(() => asked).toBe(true);

      // The answer is still on its way; the reader opens Issue 6 meanwhile.
      await click(rowTitle('issue-rows', 'Issue 6'));
      await showsIssue();
      release();
      await new Promise((r) => setTimeout(r, 50));
      const pill = rowPill('issue-rows', 'Issue 6', '.linked-pr');
      await click(inDialog('.linked-pr', '#3'));
      await showsPr();
      await closeAndSettle();

      await focused(pill);
    });

    for (const colorScheme of ['light', 'dark'] as const) {
      test(`has no axe violations on the last dialog of the chain, ${colorScheme}`, async () => {
        await scheme(colorScheme);
        await draw('pulls');
        await click(rowTitle('pr-rows', 'Pull request 1'));
        await click(inDialog('.closing-issue'));
        await click(inDialog('.linked-pr', '#2'));
        await showsPr('Pull request 2');

        expect(await axeFor.clean()).toEqual([]);
        expect(await axeFor.contrastClean()).toEqual([]);

        await new Promise((r) => setTimeout(r, 0));
        expect(await pageAxe()).toEqual([]);
      });
    }
  });
}
