import axe from 'axe-core';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { cdp, page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import {
  allowedActionsFixture,
  installAllowedActionsStandIn,
  outputFor,
} from '../../../../../tests/allowed-actions-stand-in';
import { dashboardBody } from '../../../../../tests/dashboard-body-helper';
import generated from '../../../../../tests/generated/forge-capabilities.json';
import { resetDashboardRead } from '../../../lib/data/dashboard-read.svelte.js';
import { resetForgeCapabilities } from '../../../lib/data/forges';
import { teachShippedForges } from '../../../lib/data/forges-fixture';
import { AXE_TAGS } from '../../../lib/dialogs/dialog-axe';
import { flushPendingSave } from '../../../lib/features/filters/index.js';
import Issues from './+page.svelte';

// #1593: "Hide titles matching (regex)" on the Issues page, next to the Hide
// Dependency Dashboard box. The real page is mounted over a stand-in answer
// from /api/v1/dashboard, with the app's styles. Moved from
// tests/issue-hide-title-regex.spec.ts (#5931). The pattern surviving a real
// reload stays there.
// https://github.com/alrayyes/forge-dashboard/issues/1593

function issue(number: number, overrides: Record<string, unknown> = {}) {
  return {
    forge: 'github',
    repo: 'alrayyes/app',
    number,
    title: `Issue ${number}`,
    url: `https://example.com/issues/${number}`,
    author: 'ryan',
    labels: [{ name: 'bug', color: 'd73a4a' }],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    ...overrides,
  };
}

// alrayyes/reports has only reports, by "bot", labelled "report".
const ISSUES = [
  issue(1, { title: 'Fix the login page' }),
  issue(2, { title: 'Add dark mode', author: 'claude' }),
  issue(3, {
    repo: 'alrayyes/reports',
    title: 'Weekly report for week 12',
    author: 'bot',
    labels: [{ name: 'report', color: '0366d6' }],
  }),
  issue(4, {
    repo: 'alrayyes/reports',
    title: 'WEEKLY REPORT for week 13',
    author: 'bot',
    labels: [{ name: 'report', color: '0366d6' }],
  }),
  issue(5, { title: 'Please read the weekly report format' }),
];

const table = generated as { forges: Record<string, object> };
const realFetch = window.fetch;
let answer: unknown = {};
let saves: { issue?: { hideTitleRegex?: string } }[] = [];
let unstubbed: string[] = [];
let errors: string[] = [];

const json = (value: unknown, status = 200) =>
  new Response(JSON.stringify(value), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

const onError = (e: ErrorEvent | PromiseRejectionEvent) =>
  errors.push(String('reason' in e ? e.reason : e.message));

// The filters are kept in a cookie that the next test would read too.
function clearState() {
  for (const cookie of document.cookie.split(';')) {
    const name = cookie.split('=')[0].trim();
    // biome-ignore lint/suspicious/noDocumentCookie: clearing test state
    if (name) document.cookie = `${name}=; max-age=0; path=/`;
  }
  localStorage.removeItem('related-band-open');
  sessionStorage.clear();
}

beforeEach(() => {
  clearState();
  resetDashboardRead();
  teachShippedForges();
  localStorage.setItem('related-band-open', 'true');
  saves = [];
  errors = [];
  window.addEventListener('error', onError);
  window.addEventListener('unhandledrejection', onError);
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
    const method = init?.method ?? 'GET';
    if (path === '/api/v1/dashboard') return Promise.resolve(json(answer));
    if (path === '/api/v1/status')
      return Promise.resolve(json({ phase: 'ready', version: 'dev' }));
    if (path === '/api/v1/settings/filter-state') {
      if (method !== 'PUT') return Promise.resolve(json({}));
      saves.push(JSON.parse(String(init?.body)));
      return Promise.resolve(new Response(null, { status: 204 }));
    }
    unstubbed.push(`${method} ${path}`);
    return Promise.resolve(json({ error: 'not stubbed' }, 404));
  }) as typeof fetch;
  // The stand-in every browser spec installed (tests/fixtures.ts).
  installAllowedActionsStandIn(allowedActionsFixture, outputFor);
});

afterEach(async () => {
  window.removeEventListener('error', onError);
  window.removeEventListener('unhandledrejection', onError);
  // A typed pattern is saved after a pause; send it to the stub, not to the
  // dev server after the test.
  flushPendingSave();
  window.fetch = realFetch;
  vi.unstubAllGlobals();
  await cdp().send('Emulation.setEmulatedMedia', { features: [] });
  clearState();
  resetDashboardRead();
  resetForgeCapabilities();
  expect(unstubbed, 'requests with no stubbed answer').toEqual([]);
  unstubbed = [];
});

const el = (selector: string) =>
  document.querySelector(selector) as HTMLElement;
const all = (selector: string) => [
  ...document.querySelectorAll<HTMLElement>(selector),
];
const input = () =>
  page.getByRole('textbox', { name: 'Hide titles matching (regex)' });
const field = () => input().element() as HTMLInputElement;
const note = () => el('#issue-hide-title-note');
const error = () => el('#issue-hide-title-regex-error');
const rowCount = () => all('#issue-rows > .row').length;
const text = (element: () => Element) => () =>
  element()?.textContent?.replace(/\s+/g, ' ').trim();
const resultCount = text(() => el('#result-count'));
const fill = (value: string) => userEvent.fill(input(), value);

async function open(issues = ISSUES, repoCount = 2, rows = 5) {
  await page.viewport(1280, 720);
  answer = dashboardBody({
    generatedAt: new Date().toISOString(),
    forges: [
      {
        forge: 'github',
        reachable: true,
        repoCount,
        capabilities: { ...table.forges.github },
      },
    ],
    pullRequests: [],
    issues,
    openIssueCount: issues.length,
    repos: [],
    hiddenDrafts: 0,
  });
  await render(Issues);
  await expect.poll(rowCount).toBe(rows);
}

// The choices of a shared filter, as tests/label-filter-helper.ts reads them:
// the "All ..." entry first, then the names the control offers.
async function choices(key: 'repo' | 'author' | 'label') {
  const button = el(`#shared-${key}-filter-button`);
  // Only the Label panel is opened to be read.
  const opened = key === 'label' && button.checkVisibility();
  if (opened) await userEvent.click(button);
  const names = all(
    `#shared-${key}-filter-panel .label-filter-option ${key === 'label' ? 'span' : '.pick-name'}`,
  ).map((n) => n.textContent);
  if (opened) await userEvent.click(button);
  return [`All ${key}s`, ...names];
}

test('the input sits beside the Hide Dependency Dashboard box and hides nothing while empty', async () => {
  await open();
  await expect.element(input()).toBeVisible();
  await expect.element(input()).toHaveValue('');
  await expect.element(note()).not.toBeVisible();
  await expect.element(error()).not.toBeVisible();
  const box = el('#issue-hide-dependency-dashboard').getBoundingClientRect();
  expect(Math.abs(box.y - field().getBoundingClientRect().y)).toBeLessThan(40);
});

test('a pattern hides matching titles anywhere in the title, ignoring case, and the count and note follow', async () => {
  await open();
  await fill('weekly report');

  await expect.poll(rowCount).toBe(2);
  await expect.poll(resultCount).toBe('2 of 5 issues');
  await expect.poll(text(note)).toBe('3 hidden by this pattern');
  await expect.element(error()).not.toBeVisible();
  await expect.element(input()).not.toHaveAttribute('aria-invalid', 'true');
});

test('an anchored pattern only hides titles that start that way', async () => {
  await open();
  await fill('^weekly report');

  await expect.poll(rowCount).toBe(3);
  await expect.poll(text(note)).toBe('2 hidden by this pattern');
});

test('pagination follows the hidden rows', async () => {
  const many = [
    ...Array.from({ length: 27 }, (_, i) =>
      issue(100 + i, { title: `Task ${i}` }),
    ),
    ...Array.from({ length: 3 }, (_, i) =>
      issue(200 + i, { title: `Weekly report ${i}` }),
    ),
  ];
  await open(many, 1, 25);
  await expect.poll(text(() => el('#issue-pagination-pages'))).toContain('2');

  await fill('^Weekly');

  await expect.poll(resultCount).toBe('27 of 30 issues');
  await expect.poll(rowCount).toBe(25);
  await expect.poll(text(note)).toBe('3 hidden by this pattern');
  await fill('^Task 1|^Weekly');
  await expect.poll(rowCount).toBe(16);
  await expect.element(el('#issue-pagination')).not.toBeVisible();
});

test('an invalid pattern shows a plain error, hides nothing and never throws', async () => {
  await open();
  await fill('(unclosed');

  await expect.poll(text(error)).toBe("That pattern isn't valid.");
  await expect.element(input()).toHaveAttribute('aria-invalid', 'true');
  await expect
    .element(input())
    .toHaveAttribute('aria-describedby', 'issue-hide-title-regex-error');
  await expect.poll(rowCount).toBe(5);
  await expect.element(note()).not.toBeVisible();

  await fill('^Weekly');
  await expect.element(error()).not.toBeVisible();
  await expect.element(input()).not.toHaveAttribute('aria-invalid', 'true');
  await expect.poll(rowCount).toBe(3);
  expect(errors).toEqual([]);
});

test('a catastrophic pattern is refused at once and the page stays responsive', async () => {
  await open();
  await fill('(a+)+$');

  await expect
    .poll(text(error))
    .toBe('That pattern is too complex to check safely. Try a simpler one.');
  await expect.element(input()).toHaveAttribute('aria-invalid', 'true');
  await expect
    .element(input())
    .toHaveAttribute('aria-describedby', 'issue-hide-title-regex-error');
  await expect.poll(rowCount).toBe(5);
  await fill('(a+){5}$');
  await expect.poll(text(error)).toContain('too complex');
  await expect.poll(rowCount).toBe(5);
  const started = Date.now();
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(Date.now() - started).toBeLessThan(1000);
});

test('the pattern is saved to the server with the rest of the filter state', async () => {
  await open();
  const saved = () =>
    saves.find((body) => JSON.stringify(body).includes('hideTitleRegex'));
  await fill('^Weekly');
  await expect.poll(saved, { timeout: 5000 }).toBeDefined();
  expect(saved()?.issue?.hideTitleRegex).toBe('^Weekly');
});

test('repo, author and label choices follow the rule', async () => {
  await open();
  expect(await choices('repo')).toContain('alrayyes/reports');
  expect(await choices('author')).toContain('bot');
  expect(await choices('label')).toContain('report');

  await fill('^Weekly report|^Weekly');

  await expect.poll(rowCount).toBe(3);
  expect(await choices('repo')).not.toContain('alrayyes/reports');
  expect(await choices('author')).not.toContain('bot');
  expect(await choices('label')).not.toContain('report');

  await fill('');
  expect(await choices('repo')).toContain('alrayyes/reports');
});

test('at 360px the input is shown and works', async () => {
  await open();
  await page.viewport(360, 740);
  await expect.element(input()).toBeVisible();
  const box = field().getBoundingClientRect();
  expect(box.x + box.width).toBeLessThanOrEqual(360);
  expect(document.documentElement.scrollWidth > window.innerWidth).toBe(false);

  await fill('weekly');
  await expect.poll(rowCount).toBe(2);
  await expect
    .poll(() => field().getBoundingClientRect().height)
    .toBeGreaterThanOrEqual(44);
});

test('the error line sits right under the field, before the hidden-count note', async () => {
  await open();
  await fill('(unclosed');
  await expect.element(error()).toBeVisible();
  const box = field().getBoundingClientRect();
  expect(error().getBoundingClientRect().y - (box.y + box.height)).toBeLessThan(
    40,
  );
  // 4 is DOCUMENT_POSITION_FOLLOWING: the note comes after the error.
  expect(error().compareDocumentPosition(note()) & 4).toBeTruthy();
});

for (const scheme of ['light', 'dark'] as const) {
  describe(`axe, ${scheme}`, () => {
    async function scan() {
      const results = await axe.run(document, { runOnly: AXE_TAGS });
      // It looked at something, so it does not pass on nothing.
      expect(results.passes.length).toBeGreaterThan(0);
      return results.violations;
    }

    beforeEach(async () => {
      await cdp().send('Emulation.setEmulatedMedia', {
        features: [{ name: 'prefers-color-scheme', value: scheme }],
      });
      await open();
    });

    test('with the input shown and a pattern applied', async () => {
      await fill('^Weekly');
      await expect.element(note()).toBeVisible();
      expect(await scan()).toEqual([]);
    });

    test('with the error shown', async () => {
      await fill('(unclosed');
      await expect.element(error()).toBeVisible();
      expect(await scan()).toEqual([]);
    });
  });
}
