import axe from 'axe-core';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { cdp, page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import { resetDashboardRead } from '#lib/data/dashboard-read.svelte.js';
import { detailsCache } from '#lib/data/details-cache.js';
import { resetForgeCapabilities } from '#lib/data/forges.js';
import { teachShippedForges } from '#lib/data/forges-fixture.js';
import { dashboardBody } from '../../../../../tests/dashboard-body-helper';
import generated from '../../../../../tests/generated/forge-capabilities.json';
import Bots from './+page.svelte';

// https://github.com/alrayyes/forge-dashboard/issues/4795
//
// A row with a waiting chip, a comment pill and an action but no labels was
// drawn on one line at 1280px, and the status track took the whole row: the
// title track was 0px wide. The same row with an unarmed chip (Auto-merge
// button) left the title 70px, so both stacked the chip on a line of its own.
// Neither row draws that chip now (#5886); the title is still measured.
// A row with labels already did, and is pinned here so it stays so.
// The real Bots page is mounted over a stand-in answer from /api/v1/dashboard,
// with the app's styles. Moved whole from tests/no-label-wait-title.spec.ts
// (#5931): the page only reads the dashboard.

const table = generated as { forges: Record<string, object> };

function makePR(number: number, overrides: Record<string, unknown> = {}) {
  return {
    forge: 'github',
    repo: 'alrayyes/forge-dashboard',
    number,
    title: `Bump package-${number} from 1.0.0 to 1.0.1`,
    url: `https://example.com/${number}`,
    author: 'dependabot[bot]',
    draft: false,
    ci: 'pending',
    labels: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    mergeStatus: 'blocked',
    behind: true,
    checks: { passed: 12, running: 17, waiting: 1, failed: 0 },
    autoMergeEnabled: true,
    autoMergeHeldBy: 'dashboard',
    autoMerge: {
      state: 'waiting',
      code: 'checks_pending',
      message: 'Auto-merge is waiting for checks to finish.',
    },
    status: { code: 'checks_pending', message: 'Waiting for CI to finish' },
    allowedActions: [
      {
        action: 'merge',
        blocked: {
          code: 'checks_pending',
          message: 'Waiting for CI to finish',
        },
      },
      { action: 'cancel_auto_merge' },
      { action: 'bot_rebase', primary: true },
      { action: 'bot_recreate' },
      { action: 'close' },
    ],
    reviewComments: 4,
    conversationComments: 3,
    unresolvedThreads: 2,
    kind: 'dependency',
    ...overrides,
  };
}

const UNARMED = {
  autoMergeEnabled: false,
  autoMergeHeldBy: undefined,
  autoMerge: undefined,
  allowedActions: [
    {
      action: 'merge',
      blocked: { code: 'checks_pending', message: 'Waiting for CI to finish' },
    },
    { action: 'auto_merge' },
    { action: 'bot_rebase', primary: true },
    { action: 'bot_recreate' },
    { action: 'close' },
  ],
};

const VARIANTS = [
  { name: 'an armed row', over: {} },
  { name: 'an unarmed row', over: UNARMED },
  {
    name: 'a row with labels',
    over: { labels: [{ name: 'dependencies', color: 'ededed' }] },
  },
];

const realFetch = window.fetch;
let unstubbed: string[] = [];
let answer: unknown = {};
let textSize: HTMLStyleElement | undefined;

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

const bodies: Record<string, () => unknown> = {
  '/api/v1/dashboard': () => answer,
  '/api/v1/status': () => ({ phase: 'ready', version: 'dev' }),
  '/api/v1/settings/filter-state': () => ({}),
  '/api/v1/packages': () => ({ packages: [], registryReleases: [] }),
  '/api/v1/pull-requests/details': () => ({}),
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

beforeEach(() => {
  clearState();
  resetDashboardRead();
  detailsCache.clear();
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
    const body = bodies[path];
    if (body !== undefined) return Promise.resolve(json(body()));
    unstubbed.push(`${init?.method ?? 'GET'} ${path}`);
    return Promise.resolve(json({ error: 'not stubbed' }, 404));
  }) as typeof fetch;
});

afterEach(async () => {
  window.fetch = realFetch;
  vi.unstubAllGlobals();
  textSize?.remove();
  await cdp().send('Emulation.setEmulatedMedia', { features: [] });
  clearState();
  resetForgeCapabilities();
  expect(unstubbed, 'requests with no stubbed answer').toEqual([]);
  unstubbed = [];
});

async function open(
  over: Record<string, unknown>,
  width: number,
  text: number,
  scheme: 'light' | 'dark',
) {
  await cdp().send('Emulation.setEmulatedMedia', {
    features: [{ name: 'prefers-color-scheme', value: scheme }],
  });
  await page.viewport(width, 1080);
  textSize = document.createElement('style');
  textSize.textContent = `html { font-size: ${text}% !important; }`;
  document.head.appendChild(textSize);
  answer = dashboardBody({
    generatedAt: new Date().toISOString(),
    forges: [
      {
        forge: 'github',
        reachable: true,
        repoCount: 1,
        capabilities: { ...table.forges.github },
      },
    ],
    pullRequests: [makePR(1, over)],
    issues: [],
    openIssueCount: 0,
  });
  await render(Bots);
  await expect
    .poll(() => document.querySelector('#pr-rows > .row'), { timeout: 10_000 })
    .not.toBeNull();
  await document.fonts.ready;
  return document.querySelector('#pr-rows > .row') as HTMLElement;
}

// The title is the pull request's name and may end in an ellipsis. It is
// readable when its cell keeps the room the ticket asks for: 200px at 1280px
// and up. Narrower lists and the phone card were not in the bug, and keep
// the title track they already had: 160px at 768px (the 240px repo and the
// status cell take the rest), and the card's full width on a phone. Those
// are pinned so the change does not narrow them.
const floorAt = (width: number) => (width >= 1280 ? 200 : 160);
const CASES = VARIANTS.flatMap((variant) =>
  [320, 390, 768, 1280, 1918].flatMap((width) =>
    [100, 175].flatMap((text) =>
      (['light', 'dark'] as const).map((scheme) => ({
        ...variant,
        width,
        text,
        scheme,
      })),
    ),
  ),
);

describe('A waiting row keeps a readable title (#4795)', () => {
  test.each(CASES)(
    '$name: the title is readable, $scheme, $width px, $text % text',
    async ({ over, width, text, scheme }) => {
      const row = await open(over, width, text, scheme);
      // The case is the one its name says.
      expect(document.documentElement.clientWidth).toBe(width);
      expect(matchMedia('(prefers-color-scheme: dark)').matches).toBe(
        scheme === 'dark',
      );
      expect(getComputedStyle(document.documentElement).fontSize).toBe(
        `${(16 * text) / 100}px`,
      );
      // The pill and the toggle carry the wait, so the row draws no
      // chip (#5886). The title keeps its room all the same.
      expect(row.querySelectorAll('.wait-chip')).toHaveLength(0);
      await expect
        .element(
          page.elementLocator(row).getByRole('switch', { name: 'Auto-merge' }),
          { timeout: 1000 },
        )
        .toBeVisible();

      const box = (selector: string) =>
        (row.querySelector(selector) as HTMLElement).getBoundingClientRect();
      expect(box('.title-cell').width).toBeGreaterThanOrEqual(floorAt(width));
      expect(box('.status-cell').right).toBeLessThanOrEqual(
        row.getBoundingClientRect().right + 1,
      );

      const results = await axe.run(document.body, {
        runOnly: { type: 'rule', values: ['color-contrast', 'target-size'] },
      });
      expect(results.violations.map((v) => v.id)).toEqual([]);
      // Both rules looked at something, so neither passes on nothing.
      expect(
        results.passes.map((r) => r.id).toSorted((a, b) => a.localeCompare(b)),
      ).toEqual(['color-contrast', 'target-size']);
    },
  );
});
