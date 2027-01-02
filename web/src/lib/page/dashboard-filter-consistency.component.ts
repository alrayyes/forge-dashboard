import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import generated from '../../../../tests/generated/forge-capabilities.json';
import { detailsCache } from '../data/details-cache';
import { resetForgeCapabilities } from '../data/forges';
import { teachShippedForges } from '../data/forges-fixture';
import Dashboard from './Dashboard.svelte';

// The repo, author and label choices and the group-by select stay consistent
// with the active forge and with each other: a forge pick narrows all three
// and drops "Group by forge", a repo, author or label pick narrows the other
// two, a pick that no longer exists clears itself, and a Failing CI pill
// narrows the choices too. The real Dashboard is mounted over stand-in answers
// from /api/v1/dashboard and /api/v1/dashboard/refresh, with the app's
// styles. Moved from tests/dashboard.spec.ts, "the repo/author/label filters
// and group-by stay consistent with the active forge" (#5931).

const table = generated as { forges: Record<string, object> };

const realFetch = window.fetch;
let unstubbed: string[] = [];
let details: string[] = [];
let answer: unknown = {};
let refreshed: unknown = {};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

function forgetState() {
  sessionStorage.clear();
  localStorage.clear();
  // The filters are kept in a cookie, so a pick made in one test would still
  // be on in the next.
  for (const cookie of document.cookie.split(';')) {
    const name = cookie.split('=')[0].trim();
    if (name) document.cookie = `${name}=; max-age=0; path=/`;
  }
}

beforeEach(() => {
  // The page keeps what a hover already read for the whole tab, so a row that
  // an earlier test hovered would never ask again (#8307).
  detailsCache.clear();
  forgetState();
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
    if (path === '/api/v1/dashboard/refresh')
      return Promise.resolve(json(refreshed));
    // A pointer that rests on a title for 150 ms reads its details early, and
    // a filter pick can slide a row under a pointer that hasn't moved. Whether
    // that happens depends on timing, so every test answers it (#8198).
    if (
      path === '/api/v1/pull-requests/details' ||
      path === '/api/v1/issues/details'
    ) {
      details.push(path);
      return Promise.resolve(json({}));
    }
    if (path === '/api/v1/status')
      return Promise.resolve(json({ phase: 'ready', version: 'dev' }));
    if (path === '/api/v1/settings/filter-state')
      return Promise.resolve(json({}));
    unstubbed.push(`${init?.method ?? 'GET'} ${path}`);
    return Promise.resolve(json({ error: 'not stubbed' }, 404));
  }) as typeof fetch;
});

afterEach(() => {
  forgetState();
  window.fetch = realFetch;
  vi.unstubAllGlobals();
  resetForgeCapabilities();
  expect(unstubbed, 'requests with no stubbed answer').toEqual([]);
  unstubbed = [];
  details = [];
});

const stamp = new Date().toISOString();
const BUG = { name: 'bug', color: 'd73a4a' };
const ENHANCEMENT = { name: 'enhancement', color: 'a2eeef' };

const pr = (
  number: number,
  title: string,
  forge: string,
  repo: string,
  author: string,
  labels: object[] = [],
  ci = 'success',
) => ({
  forge,
  repo,
  number,
  title,
  url: `https://example.com/${number}`,
  author,
  ci,
  labels,
  createdAt: stamp,
  updatedAt: stamp,
});

function snapshot(forges: string[], pullRequests: object[]) {
  return {
    generatedAt: stamp,
    forges: forges.map((forge) => ({
      forge,
      reachable: true,
      repoCount: 2,
      capabilities: { ...table.forges[forge] },
    })),
    repos: [],
    pullRequests,
    issues: [],
    openIssueCount: 0,
    readIntervalSeconds: 30,
  };
}

const GITHUB_A = pr(1, 'GitHub A', 'github', 'shared/tools', 'claude', [BUG]);
const FORGEJO_A = pr(2, 'Forgejo A', 'forgejo', 'shared/tools', 'ryan', [
  ENHANCEMENT,
]);
const GITHUB_ONLY = pr(
  3,
  'GitHub only',
  'github',
  'alrayyes/only-here',
  'claude',
);

async function mount(forges: string[], pullRequests: object[]) {
  answer = snapshot(forges, pullRequests);
  await page.viewport(1280, 900);
  await render(Dashboard, { view: 'pulls' });
  await expect.poll(rows, { timeout: 5000 }).toBe(pullRequests.length);
}

const mountShared = () =>
  mount(['github', 'forgejo'], [GITHUB_A, FORGEJO_A, GITHUB_ONLY]);

const rows = () => document.querySelectorAll('#pr-rows > .row').length;
const rowEls = () =>
  [...document.querySelectorAll('#pr-rows > .row')] as HTMLElement[];
const q = <T extends HTMLElement>(selector: string) =>
  document.querySelector(selector) as T;
const count = (selector: string) => document.querySelectorAll(selector).length;

type Key = 'repo' | 'author' | 'label';
const panel = (key: Key) => `#shared-${key}-filter-panel`;
const options = (key: Key) => count(`${panel(key)} .label-filter-option`);
const headings = (key: Key) => count(`${panel(key)} .pick-group-heading`);
const offered = (key: Key) =>
  [...document.querySelectorAll(`${panel(key)} input`)].map(
    (i) => (i as HTMLInputElement).value,
  );
const picked = (key: Key) =>
  [...document.querySelectorAll(`${panel(key)} input:checked`)].map(
    (i) => (i as HTMLInputElement).value,
  );
const groupOption = () =>
  q<HTMLOptionElement>('#shared-group-select option[value="forge"]');

// Opens the filter the way a person does, ticks each value, closes it.
async function togglePicks(key: Key, ...values: string[]) {
  const button = q<HTMLButtonElement>(`#shared-${key}-filter-button`);
  await page.elementLocator(button).click();
  for (const value of values)
    await page
      .elementLocator(q(`${panel(key)} input[value="${value}"]`))
      .click();
  await page.elementLocator(button).click();
}

// Leaves exactly this value ticked.
async function pickOnly(key: Key, value: string) {
  const button = q<HTMLButtonElement>(`#shared-${key}-filter-button`);
  await page.elementLocator(button).click();
  const clear = q<HTMLButtonElement>(`${panel(key)} .label-filter-clear`);
  if (!clear.disabled) await page.elementLocator(clear).click();
  await page.elementLocator(button).click();
  await togglePicks(key, value);
}

const pill = (group: string, name: string) =>
  q<HTMLButtonElement>(
    `.quick-pills[data-group="${group}"] [data-pill="${name}"]`,
  );
const selectForge = (name: string) =>
  page.elementLocator(pill('forge', name)).click();

async function expectOneRow(title: string) {
  await expect.poll(rows).toBe(1);
  await expect.element(rowEls()[0]).toBeVisible();
  expect(rowEls()[0].textContent).toContain(title);
}

test('the repo select groups options by forge when a repo name is shared, and resolves each to exactly one forge', async () => {
  await mountShared();
  expect(headings('repo')).toBe(2);
  const [first, second] = [
    ...document.querySelectorAll(`${panel('repo')} .pick-group-heading`),
  ];
  // Alphabetical by display label, same as group-by-forge's headings:
  // "Forgejo" before "GitHub".
  expect(first.textContent?.trim()).toBe('Forgejo');
  expect(second.textContent?.trim()).toBe('GitHub');

  await pickOnly('repo', 'github:shared/tools');
  await expectOneRow('GitHub A');

  await pickOnly('repo', 'forgejo:shared/tools');
  await expectOneRow('Forgejo A');
});

test('picking a forge narrows the repo, author, and label selects to that forge only, ungrouped', async () => {
  await mountShared();
  await selectForge('forgejo');

  await expect.poll(() => headings('repo')).toBe(0);
  expect(options('repo')).toBe(1); // All repos + shared/tools.
  expect(options('author')).toBe(1); // All authors + ryan.
  expect(options('label')).toBe(1); // enhancement.
});

test('clearing the forge filter widens the repo, author, and label options back out', async () => {
  await mountShared();
  await selectForge('forgejo');
  await expect.poll(() => options('author')).toBe(1);
  await selectForge('all');

  await expect.poll(() => headings('repo')).toBe(2);
  expect(options('author')).toBe(2); // All + claude + ryan.
  expect(options('label')).toBe(2); // bug + enhancement.
});

test('a repo selection that no longer exists once the forge filter narrows clears itself, not just the control', async () => {
  await mountShared();
  // A Forgejo repo is picked too: a pick on GitHub alone would leave one
  // forge in scope and the Forge filter would not be drawn (#4273).
  await pickOnly('repo', 'github:alrayyes/only-here');
  await togglePicks('repo', 'forgejo:shared/tools');
  await expect.poll(rows).toBe(2);

  await selectForge('forgejo');

  // "alrayyes/only-here" doesn't exist under Forgejo: the stale selection has
  // to clear, or this would silently show zero rows with no visible reason.
  await expect.poll(() => picked('repo')).toEqual(['forgejo:shared/tools']);
  await expectOneRow('Forgejo A');

  // Cleared for good, not only unticked in the control: widening the forge
  // again does not bring the dropped repo back.
  await selectForge('all');
  await expect.poll(() => picked('repo')).toEqual(['forgejo:shared/tools']);
  await expectOneRow('Forgejo A');
});

test('an author selection that no longer exists once the forge filter narrows clears itself', async () => {
  await mountShared();
  await pickOnly('author', 'github:claude');
  await expect.poll(rows).toBe(2);

  await selectForge('forgejo');

  await expect.poll(() => picked('author')).toEqual([]);
  await expectOneRow('Forgejo A');

  // Cleared for good: widening the forge again brings every row back, not
  // just claude's.
  await selectForge('all');
  await expect.poll(rows).toBe(3);
  expect(picked('author')).toEqual([]);
});

test('"Group by forge" is disabled once a forge is picked, and resets an active forge grouping to none', async () => {
  await mountShared();
  await page
    .elementLocator(q<HTMLSelectElement>('#shared-group-select'))
    .selectOptions('forge');
  await expect.poll(() => count('#pr-rows > h3.group-heading')).toBe(2);
  expect(groupOption().hidden).toBe(false);

  await selectForge('github');

  // Still drawn (#6171), but disabled with its reason.
  await expect.poll(() => groupOption().disabled).toBe(true);
  expect(groupOption().hidden).toBe(false);
  expect(groupOption().title).toBe('Only one forge in view');
  expect(q<HTMLSelectElement>('#shared-group-select').value).toBe('');
  expect(count('#pr-rows > h3.group-heading')).toBe(0);

  await selectForge('all');
  await expect.poll(() => groupOption().disabled).toBe(false);
});

// #550: Repo/Author/Label mutually narrow each other's own options too, not
// just have Forge narrow all three one-way.
test('picking a repo narrows the author and label selects to that repo only, still respecting an active forge', async () => {
  // A GitHub PR by another author with another label, in another repo, so the
  // repo pick alone (not the forge) is what leaves one author and one label.
  await mount(
    ['github', 'forgejo'],
    [
      GITHUB_A,
      FORGEJO_A,
      GITHUB_ONLY,
      pr(4, 'GitHub other', 'github', 'alrayyes/other', 'zed', [
        { name: 'docs', color: '0075ca' },
      ]),
    ],
  );
  await selectForge('github');
  await pickOnly('repo', 'github:shared/tools');
  await expectOneRow('GitHub A');

  // Only "GitHub A" (author claude, label bug) is under github:shared/tools:
  // "GitHub only" (alrayyes/only-here) and "Forgejo A" (ryan/enhancement) are
  // excluded by repo and forge respectively.
  expect(options('author')).toBe(1); // All + claude.
  expect(offered('author')).toEqual(['github:claude']);
  expect(options('label')).toBe(1); // bug.
  expect(offered('label')).toEqual(['bug']);
});

test('picking an author narrows the repo and label selects to that author only', async () => {
  await mountShared();
  await pickOnly('author', 'github:claude');
  await expect.poll(rows).toBe(2);

  // claude has "GitHub A" (github:shared/tools, label bug) and "GitHub only"
  // (github:alrayyes/only-here, no label): ryan's forgejo:shared/tools and its
  // "enhancement" label are excluded.
  expect(headings('repo')).toBe(0);
  expect(options('repo')).toBe(2); // The two claude repos.
  expect(offered('repo')).not.toContain('forgejo:shared/tools');
  expect(options('label')).toBe(1); // bug.
  expect(offered('label')).not.toContain('enhancement');
});

test('picking a label narrows the repo and author selects to that label only', async () => {
  await mountShared();
  await togglePicks('label', 'bug');
  await expectOneRow('GitHub A');

  // Only "GitHub A" (github:shared/tools, author claude) carries "bug".
  expect(options('repo')).toBe(1);
  expect(offered('repo')).toEqual(['github:shared/tools']);
  expect(options('author')).toBe(1);
  expect(offered('author')).not.toContain('forgejo:ryan');
});

test('a repo+author combination that stops co-occurring clears both selections, not just one', async () => {
  // A second author in that repo keeps the Author filter in the bar once the
  // repo is picked: a filter with one choice is hidden.
  await mount(
    ['github', 'forgejo'],
    [
      pr(1, 'PR 1', 'github', 'shared/tools', 'claude'),
      pr(2, 'PR 2', 'forgejo', 'shared/tools', 'ryan'),
      pr(3, 'PR 3', 'github', 'alrayyes/only-here', 'claude'),
      pr(4, 'PR 4', 'forgejo', 'shared/tools', 'zed'),
    ],
  );

  // Both picks are valid together at the time they're made: the Forgejo
  // shared/tools repo really is authored by ryan.
  await pickOnly('repo', 'forgejo:shared/tools');
  await pickOnly('author', 'forgejo:ryan');
  await expect.poll(rows).toBe(1);

  // The underlying data changes under the still-active filters (a force
  // refresh, same shape #112 guards against for Forge): ryan no longer has
  // anything under forgejo/shared/tools. Each select's own leave-one-out pool
  // still respects the other one's now-stale value at the moment this
  // recomputes (a single pass, not a fixed point), so both come up empty and
  // clear together rather than only Author doing so.
  refreshed = snapshot(
    ['github', 'forgejo'],
    [
      GITHUB_A,
      pr(
        2,
        'Forgejo A, reassigned',
        'forgejo',
        'shared/tools',
        'someone-else',
        [ENHANCEMENT],
      ),
      GITHUB_ONLY,
    ],
  );
  await page.elementLocator(q('#force-refresh-button')).click();

  await expect.poll(() => picked('repo')).toEqual([]);
  await expect.poll(() => picked('author')).toEqual([]);
  await expect.poll(rows).toBe(3);
});

test('a PR-only filter like the Failing CI pill also narrows the shared repo/author/label choices', async () => {
  await mount(
    ['github'],
    [
      pr(1, 'Passing PR', 'github', 'team/one', 'claude', [BUG]),
      pr(
        2,
        'Failing PR',
        'github',
        'team/two',
        'ryan',
        [ENHANCEMENT],
        'failure',
      ),
    ],
  );

  await page.elementLocator(pill('ci', 'failing')).click();
  await expectOneRow('Failing PR');

  // The pill narrows the list on screen, so the shared Repo/Author/Label
  // choices drop what only the passing PR the filter just hid has: offering
  // team/one, claude or bug would lead to an empty list.
  expect(offered('repo')).toEqual(['github:team/two']);
  expect(offered('author')).toEqual(['github:ryan']);
  expect(
    [
      ...document.querySelectorAll(
        `${panel('label')} .label-filter-option span`,
      ),
    ].map((s) => s.textContent),
  ).toEqual(['enhancement']);
});

test('a title the pointer rests on reads its details through the stand-in', async () => {
  await mountShared();

  q('#pr-rows .row .title').dispatchEvent(new PointerEvent('pointerenter'));

  await expect
    .poll(() => details, { timeout: 5000 })
    .toContain('/api/v1/pull-requests/details');
});
