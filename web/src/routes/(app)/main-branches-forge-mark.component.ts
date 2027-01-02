import axe from 'axe-core';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import generated from '../../../../tests/generated/forge-capabilities.json';
import { mainBranchesBody } from '../../../../tests/main-branches-body-helper';
import '../../style.css';
import {
  resetDashboardRead,
  settleDashboardRead,
} from '../../lib/data/dashboard-read.svelte.js';
import {
  registerForgeCapabilities,
  resetForgeCapabilities,
} from '../../lib/data/forges.js';
import Branches from './+page.svelte';

// Each Main branches row leads with its forge's mark, whatever the filter
// leaves: rows that change shape when a filter narrows them to one forge read
// as broken.

const realFetch = window.fetch;

const row = (forge: string, fullName: string) => ({
  forge,
  fullName,
  url: `https://example.test/${fullName}`,
  branch: 'main',
  status: 'passed',
  commit: {
    sha: 'd98f3c2',
    subject: 'fix: a change',
    author: 'somebody',
    committedAt: new Date().toISOString(),
  },
  failingJobs: [],
  finishedAt: new Date().toISOString(),
  durationSeconds: 60,
  runUrl: `https://example.test/${fullName}/actions/runs/1`,
  staleSince: null,
});

const hold = (rows: ReturnType<typeof row>[]) =>
  settleDashboardRead({
    generatedAt: new Date().toISOString(),
    forges: [],
    repos: [],
    pullRequests: [],
    issues: [],
    firstRefreshDone: true,
    mainBranches: {
      generatedAt: new Date().toISOString(),
      forges: [],
      counts: {
        failed: 0,
        running: 0,
        none: 0,
        passed: rows.length,
        total: rows.length,
      },
      branches: rows,
    },
  } as never);

const rowOf = (name: string) =>
  [
    ...document.querySelectorAll<HTMLElement>(
      '[data-testid="main-branch-row"]',
    ),
  ].find((r) => r.textContent?.includes(name));

beforeEach(async () => {
  await page.viewport(1280, 844);
  registerForgeCapabilities([
    { forge: 'github', capabilities: { brandMark: 'github', label: 'GitHub' } },
    {
      forge: 'forgejo',
      capabilities: { brandMark: 'forgejo', label: 'Forgejo' },
    },
    { forge: 'plain', capabilities: { brandMark: null, label: 'Plainforge' } },
  ]);
  window.fetch = (() =>
    Promise.resolve(
      new Response('{}', { status: 404 }),
    )) as unknown as typeof fetch;
});

afterEach(() => {
  window.fetch = realFetch;
  resetDashboardRead();
  resetForgeCapabilities();
  localStorage.clear();
});

test('a row leads with its forge mark, named for a screen reader, in place of the tag', async () => {
  hold([row('github', 'acme/one'), row('forgejo', 'acme/two')]);
  await render(Branches);
  await expect.poll(() => rowOf('acme/one')).toBeTruthy();

  const one = rowOf('acme/one') as HTMLElement;
  const mark = one.querySelector('[data-testid="main-branch-forge-mark"]');
  expect(mark?.querySelector('svg[data-mark="github"]')).not.toBeNull();
  expect(mark?.textContent?.trim()).toBe('GitHub');
  // It comes before the repository name.
  const name = one.querySelector('.mb-repo') as HTMLElement;
  expect(
    (mark?.compareDocumentPosition(name) ?? 0) &
      Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy();
  expect(one.querySelector('.forge-badge')).toBeNull();

  const two = rowOf('acme/two') as HTMLElement;
  expect(
    two
      .querySelector('[data-testid="main-branch-forge-mark"] svg')
      ?.getAttribute('data-mark'),
  ).toBe('forgejo');
});

test('with every row on one forge each row still has its mark', async () => {
  hold([row('github', 'acme/one'), row('github', 'acme/two')]);
  await render(Branches);
  await expect.poll(() => rowOf('acme/one')).toBeTruthy();

  const marks = document.querySelectorAll(
    '[data-testid="main-branch-forge-mark"] svg[data-mark="github"]',
  );
  expect(marks).toHaveLength(2);
});

test('a forge with no mark keeps its tag, which names it once', async () => {
  hold([row('github', 'acme/one'), row('plain', 'acme/two')]);
  await render(Branches);
  await expect.poll(() => rowOf('acme/two')).toBeTruthy();

  const two = rowOf('acme/two') as HTMLElement;
  const slot = two.querySelector('[data-testid="main-branch-forge-mark"]');
  expect(slot?.querySelector('svg')).toBeNull();
  expect(slot?.querySelector('.forge-badge')?.textContent?.trim()).toBe(
    'Plainforge',
  );
  // The tag is the name, so no hidden copy reads it a second time.
  expect(slot?.querySelector('.sr-only')).toBeNull();
  expect(slot?.textContent?.match(/Plainforge/g)).toHaveLength(1);
  // A forge with a mark still has its hidden name.
  expect(
    rowOf('acme/one')?.querySelector('.mb-forge .sr-only')?.textContent,
  ).toBe('GitHub');
});

// The mark beside the rest of the row, at the widths the layouts change, over a
// stand-in server. Moved from tests/main-branches-forge-mark.spec.ts (#5931).
describe('the mark in the drawn row', () => {
  const table = generated as { forges: Record<string, object> };
  const forgeHealth = (forge: string, over: Record<string, unknown> = {}) => ({
    forge,
    reachable: true,
    repoCount: 1,
    capabilities: { ...table.forges[forge] },
    ...over,
  });

  const minutesAgo = (n: number) =>
    new Date(Date.now() - n * 60_000).toISOString();

  function markRow(
    forge: 'github' | 'forgejo',
    fullName: string,
    version?: string,
  ) {
    return {
      forge,
      fullName,
      url: `https://example.com/${fullName}`,
      branch: 'main',
      status: 'passed',
      commit: {
        sha: 'd98f3c2',
        subject: `fix: change in ${fullName}`,
        author: 'sam-example',
        committedAt: minutesAgo(10),
      },
      failingJobs: [] as string[],
      checks: {
        passed: 0,
        running: 0,
        waiting: 0,
        failed: 0,
        skipped: 0,
        unknown: 0,
      },
      latestRelease: version
        ? {
            tag: version,
            url: `https://example.com/${fullName}/releases/tag/${version}`,
          }
        : null,
      finishedAt: minutesAgo(5),
      durationSeconds: 105,
      runUrl: `https://example.com/${fullName}/actions/runs/1`,
      staleSince: null,
    };
  }

  const ROWS = [
    markRow('github', 'example-org/shop', 'v4.2.0'),
    markRow('forgejo', 'example-team/infra'),
    markRow('github', 'example-org/notes'),
  ];

  beforeEach(() => {
    // The live stream never connects.
    vi.stubGlobal(
      'EventSource',
      class {
        readyState = 0;
        addEventListener() {}
        removeEventListener() {}
        close() {}
      },
    );
    window.fetch = ((input: RequestInfo | URL) => {
      const at = String(input instanceof Request ? input.url : input);
      return Promise.resolve(
        at.includes('/api/v1/main-branches')
          ? new Response(
              JSON.stringify(
                mainBranchesBody({
                  generatedAt: new Date().toISOString(),
                  forges: [forgeHealth('github'), forgeHealth('forgejo')],
                  counts: {
                    failed: 0,
                    passed: ROWS.length,
                    running: 0,
                    cancelled: 0,
                    awaitingApproval: 0,
                    unknown: 0,
                    none: 0,
                    total: ROWS.length,
                  },
                  branches: ROWS,
                }),
              ),
            )
          : new Response('{}', { status: 404 }),
      );
    }) as typeof fetch;
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    sessionStorage.clear();
  });

  const need = (el: Element | null | undefined, what: string) => {
    if (!el) throw new Error(`no ${what}`);
    return el as HTMLElement;
  };
  const visible = (el: Element) =>
    expect.element(page.elementLocator(el)).toBeVisible();

  for (const width of [1280, 1920, 390]) {
    test(`each row leads with its forge's mark at ${width}px, and axe is clean`, async () => {
      await page.viewport(width, 900);
      await render(Branches);
      await expect.poll(() => rowOf('example-org/shop')).toBeTruthy();
      const shop = need(rowOf('example-org/shop'), 'shop row');
      const infra = need(rowOf('example-team/infra'), 'infra row');
      const part = (row: HTMLElement, sel: string) =>
        need(row.querySelector(sel), sel);

      await visible(part(shop, 'svg[data-mark="github"]'));
      await visible(part(infra, 'svg[data-mark="forgejo"]'));
      // The mark is named for a screen reader, and the tag is gone.
      const slot = '[data-testid="main-branch-forge-mark"]';
      expect(part(shop, slot).textContent?.trim()).toBe('GitHub');
      expect(part(infra, slot).textContent?.trim()).toBe('Forgejo');
      expect(document.querySelectorAll('.mb-top .forge-badge')).toHaveLength(0);

      // The mark sits before the repository name, on the same line.
      const mark = part(shop, '.mb-forge').getBoundingClientRect();
      const name = part(shop, '.mb-repo').getBoundingClientRect();
      expect(mark.width).toBeGreaterThan(0);
      expect(mark.right).toBeLessThanOrEqual(name.x + 1);
      expect(Math.abs(mark.y - name.y)).toBeLessThan(20);

      // The repository column puts the version under the name. Narrow layouts
      // keep it on the name's line while the name is short.
      const release = part(shop, '[data-testid="main-branch-release"]');
      const version = release.getBoundingClientRect();
      if (width > 1103)
        expect(version.y).toBeGreaterThanOrEqual(name.bottom - 1);
      else expect(Math.abs(version.y - name.y)).toBeLessThan(20);

      // Nothing else moved: the rail is still the row's coloured left border,
      // and the version link is still drawn.
      expect(getComputedStyle(shop).borderLeftWidth).toBe('4px');
      await visible(release);

      // No sideways overflow.
      expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(
        document.documentElement.clientWidth,
      );

      const result = await axe.run(document.body, {
        runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'],
      });
      expect(result.violations.map((v) => v.id)).toEqual([]);
    });
  }

  test('with the filters leaving one forge, the mark stays (#7724)', async () => {
    await render(Branches);
    await expect.poll(() => rowOf('example-org/shop')).toBeTruthy();

    await page.getByRole('radio', { name: /^Forgejo \d/ }).click();
    await expect
      .poll(
        () =>
          document.querySelectorAll('[data-testid="main-branch-row"]').length,
      )
      .toBe(1);
    expect(
      document.querySelectorAll('[data-testid="main-branch-forge-mark"]'),
    ).toHaveLength(1);
  });
});
