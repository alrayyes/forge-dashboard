import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { cdp, page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import { dashboardBody } from '../../../../tests/dashboard-body-helper';
import { issueDetailsBody } from '../../../../tests/details-body-helper';
import generated from '../../../../tests/generated/forge-capabilities.json';
import { resetForgeCapabilities } from '../data/forges';
import { teachShippedForges } from '../data/forges-fixture';
import { dialogAxe } from '../dialogs/dialog-axe';
import Dashboard from './Dashboard.svelte';

// The issue dialog lists an issue's sub-issues after the description and what
// blocks it above (#8047). The real Dashboard is mounted over stand-in answers
// from /api/v1/dashboard and the details endpoint, with the app's styles. The
// sections' markup has its own tests; this proves the dialog draws them in
// order from the endpoint's answer, and that a row opens that issue in place.
// Moved whole from tests/issue-dialog-sub-issues.spec.ts (#5931): the page only
// reads those two, so the component proves the same things.

const NOW = new Date().toISOString();
const REPO = 'demo-lab/portal';

const issue = (number: number, title: string, over: object = {}) => ({
  forge: 'github',
  repo: REPO,
  number,
  title,
  url: `https://example.com/issues/${number}`,
  author: 'demo-user',
  authorAvatarUrl: '',
  labels: [],
  createdAt: NOW,
  updatedAt: NOW,
  ...over,
});

const noReactions = {
  thumbsUp: { count: 0, logins: [] },
  thumbsDown: { count: 0, logins: [] },
};

const body = (text: string, over: object = {}) =>
  issueDetailsBody({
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
    ...over,
  });

const link = (number: number, state: 'open' | 'closed', over: object = {}) => ({
  repo: REPO,
  number,
  title: `Step ${number}`,
  state,
  ...over,
});

const PARENT = body('The parent.', {
  subIssueProgress: { done: 2, total: 4 },
  subIssues: [
    link(61, 'open', {
      blockedBy: { open: 1, blockers: [{ repo: REPO, number: 62 }] },
    }),
    link(62, 'open'),
    link(63, 'closed'),
    link(64, 'closed'),
    link(12, 'open', { repo: 'demo-lab/other', title: 'Elsewhere' }),
  ],
  blockers: [link(9, 'open', { title: 'Ship the API' })],
});

const realFetch = window.fetch;
let unstubbed: string[] = [];

const json = (answer: unknown, status = 200) =>
  new Response(JSON.stringify(answer), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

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
  clearState();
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
  const answer = dashboardBody({
    generatedAt: NOW,
    forges: [
      {
        forge: 'github',
        reachable: true,
        repoCount: 1,
        capabilities: { ...generated.forges.github },
      },
    ],
    pullRequests: [],
    issues: [
      issue(7, 'Parent', {
        subIssues: { done: 2, total: 4 },
        blockedBy: { open: 1, blockers: [{ repo: REPO, number: 9 }] },
      }),
      issue(61, 'Step 61'),
    ],
  });
  window.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), window.location.origin);
    if (url.pathname === '/api/v1/issues/details') {
      if (url.searchParams.get('cached') === 'true')
        return Promise.resolve(json({ error: 'nothing kept' }, 404));
      return Promise.resolve(
        json(url.searchParams.get('number') === '7' ? PARENT : body('A step.')),
      );
    }
    if (url.pathname === '/api/v1/dashboard')
      return Promise.resolve(json(answer));
    if (url.pathname === '/api/v1/status')
      return Promise.resolve(json({ phase: 'ready', version: 'dev' }));
    if (url.pathname === '/api/v1/settings/filter-state')
      return Promise.resolve(json({}));
    unstubbed.push(`${init?.method ?? 'GET'} ${url.pathname}`);
    return Promise.resolve(json({ error: 'not stubbed' }, 404));
  }) as typeof fetch;
  await page.viewport(1280, 720);
});

afterEach(async () => {
  modal()?.close();
  axeFor.reset();
  await cdp().send('Emulation.setEmulatedMedia', { features: [] });
  window.fetch = realFetch;
  vi.unstubAllGlobals();
  clearState();
  resetForgeCapabilities();
  expect(unstubbed, 'requests with no stubbed answer').toEqual([]);
  unstubbed = [];
});

async function draw() {
  await render(Dashboard, { view: 'issues' });
  await expect
    .poll(() => document.querySelectorAll('#issue-rows .row').length)
    .toBe(2);
}

const row = () =>
  page.elementLocator(document.querySelector('#issue-rows .row') as Element);
const dialog = () => page.getByRole('dialog', { name: /^Issue details/ });

async function open() {
  await draw();
  await page
    .elementLocator(document.querySelector('#issue-rows') as Element)
    .getByRole('button', { name: /^#7 / })
    .click();
  await expect.element(dialog()).toBeVisible();
}

const headings = () =>
  [...modal().querySelectorAll('.details-section > h3')].map((h) =>
    h.textContent?.replace(/\s+/g, ' ').trim(),
  );

test('Blocked by sits above the description and Sub-issues below it', async () => {
  await open();
  await expect
    .poll(headings)
    .toEqual(['Blocked by', 'Description', 'Sub-issues', 'Comments (0)']);
  await expect
    .element(dialog().getByRole('link', { name: /^#9 Ship the API/ }))
    .toBeVisible();
  await expect.element(dialog().getByText('2 of 4 done')).toBeVisible();
});

test('open sub-issues are listed, the blocked one says what blocks it', async () => {
  await open();
  const rows = dialog().getByRole('link', { name: /Step|Elsewhere/ });
  await expect.poll(() => rows.elements().length).toBe(3);
  const blocked = dialog().getByRole('link', { name: /#61 Step 61/ });
  await expect
    .poll(() => blocked.element().textContent?.replace(/\s+/g, ' '))
    .toContain('Blocked by #62');
  await expect
    .element(dialog().getByRole('link', { name: /demo-lab\/other#12/ }))
    .toBeVisible();
  expect(dialog().getByText('Step 63').elements()).toHaveLength(0);
});

test('the fold shows the finished ones crossed out, and hides them again', async () => {
  await open();
  const fold = dialog().getByRole('button', { name: 'Show 2 done' });
  await expect.element(fold).toHaveAttribute('aria-expanded', 'false');
  await fold.click();
  const done = dialog().getByRole('link', { name: /#63 Step 63/ });
  await expect.element(done).toBeVisible();
  expect(
    getComputedStyle(done.element().querySelector('.crossed') as Element)
      .textDecorationLine,
  ).toBe('line-through');
  await dialog().getByRole('button', { name: 'Hide 2 done' }).click();
  await expect.element(done).not.toBeInTheDocument();
});

test('pressing a sub-issue opens that issue in the dialog', async () => {
  await open();
  await dialog()
    .getByRole('link', { name: /#61 Step 61/ })
    .click();
  await expect
    .element(dialog())
    .toHaveAccessibleName(`Issue details: ${REPO} #61`);
  await expect.element(dialog().getByText('A step.')).toBeVisible();
});

test('the row chips open the dialog at their section', async () => {
  await draw();
  const chip = row().getByRole('button', { name: '2 of 4 done' });
  await chip.click();
  await expect.element(dialog()).toBeVisible();
  const heading = dialog().getByRole('heading', { name: 'Sub-issues' });
  await expect.element(heading).toHaveFocus();
  await expect.element(heading).toBeInViewport();
  await dialog().getByRole('button', { name: 'Close details' }).click();
  await expect.poll(modal).toBeNull();
  await expect.element(chip).toHaveFocus();
  await row()
    .getByRole('button', { name: /^Blocked by/ })
    .click();
  await expect
    .element(dialog().getByRole('heading', { name: 'Blocked by' }))
    .toHaveFocus();
});

test.for(
  (['light', 'dark'] as const).flatMap((scheme) =>
    [390, 768, 1280].map((width) => ({ scheme, width })),
  ),
)('has no axe violations, $scheme, width $width', async ({ scheme, width }) => {
  await cdp().send('Emulation.setEmulatedMedia', {
    features: [{ name: 'prefers-color-scheme', value: scheme }],
  });
  await page.viewport(width, 900);
  await open();
  await dialog().getByRole('button', { name: 'Show 2 done' }).click();
  await expect
    .element(dialog().getByRole('link', { name: /#63 Step 63/ }))
    .toBeVisible();
  expect(matchMedia(`(prefers-color-scheme: ${scheme})`).matches).toBe(true);
  const root = document.documentElement;
  expect(root.scrollWidth - window.innerWidth).toBeLessThanOrEqual(0);
  expect(await axeFor.clean(), 'axe').toEqual([]);
  expect(await axeFor.contrastClean(), 'contrast').toEqual([]);
});
