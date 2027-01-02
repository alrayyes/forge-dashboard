import axe from 'axe-core';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { cdp, page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import { resetDashboardRead } from '#lib/data/dashboard-read.svelte.js';
import { resetForgeCapabilities } from '#lib/data/forges.js';
import { teachShippedForges } from '#lib/data/forges-fixture.js';
import { AXE_TAGS } from '#lib/dialogs/dialog-axe.js';
import { dashboardBody } from '../../../../../tests/dashboard-body-helper';
import generated from '../../../../../tests/generated/forge-capabilities.json';
import PullRequests from './+page.svelte';

// The CI pill is one fill pill in a fixed-width cell. While a run goes it shows
// the word and one count, "12/44", and its fill grows as checks finish; when it
// is done it shows the word alone. Its cell never changes with the state, so a
// poll moves nothing. The count is only drawn when the list of checks is
// complete, because the total is not final until then.
//
// Moved from tests/ci-pill-fill.spec.ts (#5931). The real page is mounted over
// a stand-in answer from /api/v1/dashboard, with the app's styles, in a
// viewport of the width each test names.

type Counts = Record<string, number>;

function pr(number: number, title: string, ci: string, checks?: Counts) {
  return {
    forge: 'github',
    repo: 'alrayyes/app',
    number,
    title,
    url: `https://example.test/alrayyes/app/pull/${number}`,
    author: 'ryankes',
    draft: false,
    ci,
    // All six counts, as the server sends them: zeros when the row has none.
    checks: {
      passed: 0,
      running: 0,
      waiting: 0,
      failed: 0,
      skipped: 0,
      unknown: 0,
      ...checks,
    },
    labels: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date(Date.now() - number * 1000).toISOString(),
    mergeStatus: 'blocked',
    behind: false,
    kind: 'regular',
    allowedActions: [{ action: 'close' }],
    checksIncomplete: false,
    awaitingWorkflowApproval: false,
    runAwaitingApproval: 'not_waiting',
  };
}

const PRS = [
  pr(1, 'zz Going', 'pending', {
    passed: 12,
    running: 2,
    waiting: 30,
    failed: 0,
  }),
  pr(2, 'zz Passed', 'success', {
    passed: 44,
    running: 0,
    waiting: 0,
    failed: 0,
  }),
  pr(3, 'zz Failed', 'failure', {
    passed: 40,
    running: 0,
    waiting: 0,
    failed: 4,
  }),
  pr(4, 'zz Failing', 'failure', {
    passed: 10,
    running: 3,
    waiting: 28,
    failed: 3,
  }),
  pr(5, 'zz Skipped', 'success', {
    passed: 3,
    running: 0,
    waiting: 0,
    failed: 0,
    skipped: 3,
  }),
  pr(6, 'zz Cancelled', 'cancelled', {
    passed: 4,
    running: 0,
    waiting: 0,
    failed: 0,
    cancelled: 9,
  }),
  pr(7, 'zz No counts', 'pending'),
  pr(8, 'zz Nothing', 'none'),
  {
    ...pr(9, 'zz Incomplete', 'pending', {
      passed: 1,
      running: 1,
      waiting: 2,
      failed: 0,
    }),
    checksIncomplete: true,
  },
  {
    ...pr(10, 'zz Approval', 'pending', {
      passed: 1,
      running: 0,
      waiting: 2,
      failed: 0,
    }),
    awaitingWorkflowApproval: true,
    runAwaitingApproval: 'waiting',
  },
];

const table = generated as { forges: Record<string, object> };
const answer = () =>
  dashboardBody({
    generatedAt: new Date().toISOString(),
    forges: [
      {
        forge: 'github',
        reachable: true,
        repoCount: 1,
        capabilities: table.forges.github,
      },
    ],
    pullRequests: PRS,
    issues: [],
    repos: [],
    hiddenDrafts: 0,
    firstRefreshDone: true,
  });

const realFetch = window.fetch;
let unstubbed: string[] = [];

const json = (value: unknown, status = 200) =>
  new Response(JSON.stringify(value), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

const emulate = (name: string, value: string) =>
  cdp().send('Emulation.setEmulatedMedia', { features: [{ name, value }] });

function clearState() {
  localStorage.clear();
  sessionStorage.clear();
}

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
    if (path === '/api/v1/dashboard') return Promise.resolve(json(answer()));
    if (path === '/api/v1/status')
      return Promise.resolve(json({ phase: 'ready', version: 'dev' }));
    if (path === '/api/v1/settings/filter-state')
      return Promise.resolve(json({}));
    unstubbed.push(`${init?.method ?? 'GET'} ${path}`);
    return Promise.resolve(json({ error: 'not stubbed' }, 404));
  }) as typeof fetch;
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

const all = (selector: string) => [
  ...document.querySelectorAll<HTMLElement>(selector),
];

async function open(width = 1280, height = 800) {
  await page.viewport(width, height);
  await render(PullRequests);
  await expect
    .poll(() => all('#pr-rows > .row').length, { timeout: 10_000 })
    .toBe(PRS.length);
  await document.fonts.ready;
}

function pill(title: string): HTMLElement {
  const row = all('#pr-rows > .row').find((r) =>
    r.textContent?.includes(`zz ${title}`),
  );
  const found = row?.querySelector<HTMLElement>('.ci-pill');
  if (!found) throw new Error(`no pill for ${title}`);
  return found;
}
const part = (title: string, selector: string) =>
  pill(title)
    .querySelector(`.ci-label:not(.ci-label-over) ${selector}`)
    ?.textContent?.trim();
const word = (title: string) => part(title, '.ci-word');
const count = (title: string) => part(title, '.ci-count');
const fill = (title: string) =>
  getComputedStyle(pill(title)).getPropertyValue('--fill').trim();
const filled = (title: string) => pill(title).classList.contains('filled');
const named = (title: string) =>
  expect.element(page.elementLocator(pill(title)));

test('a running pill shows the word, one count and a fill of the done share', async () => {
  await open();

  expect(word('Going')).toBe('Running');
  expect(count('Going')).toBe('12/44');
  // 12 of 44 checks have finished.
  expect(fill('Going')).toBe('27.3%');
  expect(filled('Going')).toBe(true);
});

test('a finished pill fills whole and draws no count', async () => {
  await open();

  expect(word('Passed')).toBe('Passed');
  expect(count('Passed')).toBe('');
  expect(fill('Passed')).toBe('100%');
  expect(word('Failed')).toBe('Failed');
  expect(count('Failed')).toBe('');
});

test('a failure with checks still going says Failing and draws the failing glyph', async () => {
  await open();

  expect(word('Failing')).toBe('Failing');
  expect(count('Failing')).toBe('13/44');
  await expect
    .element(
      page.elementLocator(
        pill('Failing').querySelector(
          '.ci-label:not(.ci-label-over) svg[data-glyph="failing"]',
        ) as unknown as HTMLElement,
      ),
    )
    .toBeVisible();
  expect(
    pill('Failed').querySelectorAll('svg[data-glyph="failing"]'),
  ).toHaveLength(0);
});

test('a fully skipped pass says Skipped and draws no fill', async () => {
  await open();

  expect(word('Skipped')).toBe('Skipped');
  expect(filled('Skipped')).toBe(false);
});

test('a cancelled pill keeps its word and draws no count', async () => {
  await open();

  expect(word('Cancelled')).toBe('Cancelled');
  expect(count('Cancelled')).toBe('');
  expect(filled('Cancelled')).toBe(false);
  await named('Cancelled').toHaveAccessibleName(
    /^Cancelled 4 passed, 9 cancelled$/,
  );
});

test('a pill with no counts, or no checks, is the plain pill', async () => {
  await open();

  expect(word('No counts')).toBe('Running');
  expect(count('No counts')).toBe('');
  expect(filled('No counts')).toBe(false);
  expect(word('Nothing')).toBe('No checks');
});

test('an incomplete list draws no count and no fill, and the name says why', async () => {
  await open();

  expect(word('Incomplete')).toBe('Running');
  expect(count('Incomplete')).toBe('');
  expect(filled('Incomplete')).toBe(false);
  await named('Incomplete').toHaveAccessibleName(
    /The list of checks is not complete yet/,
  );
});

test('awaiting approval shows the short word and says the whole phrase in its name', async () => {
  await open();

  expect(word('Approval')).toBe('Approval');
  await named('Approval').toHaveAccessibleName(/Waiting for workflow approval/);
});

test('the name starts with the visible word and adds the count in words', async () => {
  await open();

  await named('Going').toHaveAccessibleName('Running 12 of 44 checks done');
  await named('Going').toHaveAccessibleDescription('Open pipeline');
  await named('Passed').toHaveAccessibleName('Passed 44 checks passed');
  await named('Failed').toHaveAccessibleName('Failed 4 of 44 checks failed');
});

test.each([
  ['reduce', '0s'],
  ['no-preference', '0.4s'],
])(
  "when motion is %s the fill and the word's overlay transition for %s",
  async (motion, expected) => {
    await emulate('prefers-reduced-motion', motion);
    await open();

    const durations = [
      ...pill('Going').querySelectorAll('.ci-fill, .ci-label-over'),
    ].map((e) => getComputedStyle(e).transitionDuration);

    expect(durations).toEqual([expected, expected]);
  },
);

test('a pill has no hover-only tooltip', async () => {
  await open();

  await userEvent.hover(pill('Going'));
  pill('Going').focus();

  expect(all('.ci-pill-tip, .ci-pill [role="tooltip"]')).toHaveLength(0);
  expect(pill('Going').getAttribute('title')).toBeFalsy();
});

// The pill has one size in every state, at every width: a poll that changes a
// word or a count must not move a neighbour.
for (const [width, height, minHeight] of [
  [1280, 800, 24],
  [1920, 1080, 24],
  [390, 844, 44],
] as const) {
  test(`at ${width}px every state draws the same box, and a button is a big enough target`, async () => {
    await open(width, height);
    const boxes = all('#pr-rows .ci-pill').map((e) => {
      const r = e.getBoundingClientRect();
      return {
        button: e.tagName === 'BUTTON',
        w: Math.round(r.width),
        h: Math.round(r.height),
      };
    });
    const buttons = boxes.filter((b) => b.button);

    expect(boxes).toHaveLength(PRS.length);
    // A plain badge (no checks) opens nothing, so the phone's taller target
    // is for the buttons; its width is the same.
    expect(new Set(boxes.map((b) => b.w)).size).toBe(1);
    expect(buttons.length).toBeGreaterThan(5);
    expect(new Set(buttons.map((b) => b.h)).size).toBe(1);
    expect(buttons[0].h).toBeGreaterThanOrEqual(minHeight);
    expect(Math.min(...boxes.map((b) => b.h))).toBeGreaterThanOrEqual(24);
  });

  test(`at ${width}px no word is clipped and the page does not scroll sideways`, async () => {
    await open(width, height);
    const clipped = all('#pr-rows .ci-label:not(.ci-label-over)')
      .filter((e) => e.scrollWidth > e.clientWidth)
      .map((e) => e.textContent);

    expect(clipped).toEqual([]);
    expect(
      document.documentElement.scrollWidth - window.innerWidth,
    ).toBeLessThanOrEqual(0);
  });

  for (const scheme of ['light', 'dark']) {
    test(`at ${width}px has no axe violations, ${scheme}`, async () => {
      await emulate('prefers-color-scheme', scheme);
      await open(width, height);
      const results = await axe.run(document.body, {
        runOnly: { type: 'tag', values: AXE_TAGS },
      });

      expect(results.violations).toEqual([]);
    });
  }
}
