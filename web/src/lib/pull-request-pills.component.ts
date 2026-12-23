import axe from 'axe-core';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import {
  allowedActionsFixture,
  allowedActionsFor,
  kindFor,
  outputFor,
  type StandInPR,
  statusFor,
} from '../../../tests/allowed-actions-stand-in';
import generated from '../../../tests/generated/forge-capabilities.json';
import Dashboard from './Dashboard.svelte';
import { resetForgeCapabilities } from './forges';
import { teachShippedForges } from './forges-fixture';

// The status pills on a pull request row: Conflict, Blocked, Behind and
// Auto-merge on, and the ones that must stay off. The real Dashboard is mounted
// over a stand-in answer from /api/v1/dashboard, with the app's styles. Moved
// from tests/dashboard.spec.ts, "merge status and auto-merge pills" (#5931).

const WCAG = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];
const table = generated as { forges: Record<string, object> };

type Item = Record<string, unknown>;

function pr(over: Item = {}): Item {
  return {
    forge: 'github',
    repo: 'alrayyes/forge-dashboard',
    number: 1,
    title: 'A pull request',
    url: 'https://example.com/1',
    author: 'claude',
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

beforeEach(() => {
  // The page keeps its last answer in the tab and draws it before the first
  // read, so a test starts with none.
  sessionStorage.clear();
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
  sessionStorage.clear();
  resetForgeCapabilities();
  unstubbed = [];
});

// What the server adds to each pull request (allowedActions, status, kind and
// outOfDate), from the same table the e2e stand-in reads: the raw fields stay
// the test's, the rest is the server's answer for them.
function served(item: Item): Item {
  const raw = item as unknown as StandInPR;
  return {
    allowedActions: allowedActionsFor(raw),
    status: statusFor(raw),
    kind: kindFor(raw),
    outOfDate: outputFor(allowedActionsFixture, {
      forge: 'github',
      behind: raw.behind,
      empty: raw.empty,
    }).outOfDate,
    ...item,
  };
}

async function open(view: 'pulls' | 'bots', raw: Item[]) {
  const pullRequests = raw.map(served);
  answer = {
    generatedAt: new Date().toISOString(),
    forges: ['github', 'forgejo'].map((forge) => ({
      forge,
      reachable: true,
      repoCount: 1,
      capabilities: { ...table.forges[forge] },
    })),
    pullRequests,
    issues: [],
    openIssueCount: 0,
    readIntervalSeconds: 30,
  };
  await page.viewport(1280, 900);
  const screen = await render(Dashboard, { view });
  await expect
    .poll(() => document.querySelectorAll('#pr-rows > .row').length)
    .toBe(pullRequests.length);
  return screen;
}

const count = (selector: string) => document.querySelectorAll(selector).length;
const text = (selector: string) =>
  document.querySelector(selector)?.textContent?.trim();

afterEach(() => {
  expect(unstubbed, 'requests with no stubbed answer').toEqual([]);
});

test('a clean, non-auto-merge pull request shows neither pill', async () => {
  await open('pulls', [pr()]);
  expect(count('.merge-pill')).toBe(0);
});

for (const ci of ['success', 'pending'] as const) {
  test(`a conflicting pull request shows the Conflict chip, not a boxed note (CI ${ci})`, async () => {
    await open('pulls', [pr({ mergeStatus: 'conflicting', ci })]);
    // The Conflict chip says it once, with no boxed note (#4655).
    expect(count('#pr-rows .merge-pill')).toBe(1);
    expect(text('#pr-rows .merge-pill')).toBe('Conflict');
    expect(count('#pr-rows .status-area')).toBe(0);
    // The forge mark's label comes first in the row (#8382), so read them all.
    const hidden = [...document.querySelectorAll('#pr-rows .sr-only')].map(
      (el) => el.textContent?.trim(),
    );
    expect(hidden.join(' ')).toContain('Merge conflict');
  });
}

for (const [name, over, shown] of [
  ['a blocked pull request shows the blocked pill', { ci: 'success' }, true],
  [
    'a blocked pull request with no CI still shows the blocked pill',
    { ci: 'none' },
    true,
  ],
  [
    'a blocked pull request whose CI is still running shows no blocked pill',
    { ci: 'pending' },
    false,
  ],
  [
    'a blocked pull request whose CI is failing shows the failing CI pill and no blocked pill',
    { ci: 'failure' },
    false,
  ],
] as const) {
  test(name, async () => {
    await open('pulls', [pr({ mergeStatus: 'blocked', ...over })]);
    expect(count('#pr-rows .merge-pill.blocked')).toBe(shown ? 1 : 0);
    if (shown)
      expect(text('#pr-rows .merge-pill.blocked')).toContain('Blocked');
    if (over.ci === 'failure')
      expect(text('#pr-rows > .row .ci-pill')).toContain('Failed');
  });
}

test('a pull request with auto-merge enabled shows the auto-merge pill', async () => {
  await open('pulls', [pr({ autoMergeEnabled: true })]);
  expect(count('#pr-rows .attr-chip.auto-merge')).toBe(1);
  expect(text('#pr-rows .attr-chip.auto-merge')).toBe('Auto-merge on');
});

test('auto-merge not reported by the forge shows no pill, not a false "not enabled"', async () => {
  // autoMergeEnabled omitted entirely, as for Forgejo, whose SDK has no read
  // capability for it.
  await open('pulls', [pr({ forge: 'forgejo' })]);
  expect(count('.attr-chip.auto-merge')).toBe(0);
});

test('has no axe-core violations with both pills, a failing CI pill and a Forgejo badge rendered', async () => {
  // Regression test for #305 and #235: the blocked pill and a Forgejo mark
  // have to be in a scanned state.
  await open('pulls', [
    pr({ number: 1, mergeStatus: 'conflicting' }),
    pr({ number: 2, autoMergeEnabled: true }),
    pr({ number: 3, mergeStatus: 'blocked' }),
    pr({ number: 4, forge: 'forgejo', repo: 'alrayyes/a' }),
    // The failing CI pill, with the Blocked pill left off (#1561).
    pr({ number: 5, mergeStatus: 'blocked', ci: 'failure' }),
  ]);
  expect(count('#pr-rows svg.forge-mark[data-mark="forgejo"]')).toBe(1);
  await expect
    .element(
      document.querySelector(
        '#pr-rows svg.forge-mark[data-mark="forgejo"]',
      ) as HTMLElement,
    )
    .toBeVisible();
  await expect
    .element(document.querySelector('#pr-rows .ci-pill.failure') as HTMLElement)
    .toBeVisible();
  const { violations } = await axe.run(document, { runOnly: WCAG });
  expect(violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
});

// A bot-managed pull request never gets the Update branch button, so without a
// dedicated pill being behind was invisible on that row. Bot pull requests are
// on the Bots page (#1192).
for (const author of ['dependabot', 'renovate[bot]']) {
  test(`a behind ${author} pull request shows the Behind chip`, async () => {
    await open('bots', [pr({ author, behind: true })]);
    expect(count('#pr-rows .merge-pill.behind')).toBe(1);
    expect(text('#pr-rows .merge-pill.behind')).toContain('Behind');
  });
}

// A behind pull request has one Update branch, beside its Behind chip, on its
// row and in its pop-up header, and no Out of date chip (#3770, #7280). The
// footer has none.
test('a behind, non-bot-managed pull request offers one live Update branch beside its Behind chip on its row and in its pop-up, with no Out of date pill', async () => {
  await open('pulls', [pr({ behind: true })]);
  const row = document.querySelector('#pr-rows .row') as HTMLElement;
  expect(row.querySelectorAll('.attr-chip.behind')).toHaveLength(0);
  const updates = (root: Element) =>
    [...root.querySelectorAll('button')].filter(
      (b) =>
        (b.getAttribute('aria-label') ?? b.textContent?.trim()) ===
        'Update branch',
    );
  expect(updates(row)).toHaveLength(1);
  const [update] = updates(row);
  expect(update.disabled).toBe(false);
  expect(
    update.closest('.behind-widget')?.querySelector('.merge-pill.behind'),
  ).not.toBeNull();
  await page.getByRole('button', { name: /^#1 / }).click();
  const dialog = page.getByRole('dialog', { name: /^Pull request details/ });
  await expect.element(dialog).toBeVisible();
  await expect
    .poll(() => updates(dialog.element() as HTMLElement).length)
    .toBe(1);
  const inDialog = updates(dialog.element() as HTMLElement)[0];
  expect(inDialog.closest('.details-footer')).toBeNull();
  expect(inDialog.closest('.behind-widget')).not.toBeNull();
  expect(dialog.element().querySelectorAll('.attr-chip.behind')).toHaveLength(
    0,
  );
});

for (const [name, over] of [
  ['a Dependabot pull request that is not behind', { behind: false }],
  ['an empty, behind Dependabot pull request', { behind: true, empty: true }],
] as const) {
  test(`${name} shows no Out of date pill`, async () => {
    await open('bots', [pr({ author: 'dependabot', ...over })]);
    expect(count('.attr-chip.behind')).toBe(0);
  });
}
