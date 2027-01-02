import axe from 'axe-core';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import '../../style.css';
import { MilestonesPage } from '#lib/features/milestones/index.js';
import {
  resetDashboardRead,
  settleDashboardRead,
} from '../../lib/data/dashboard-read.svelte.js';
import {
  registerForgeCapabilities,
  resetForgeCapabilities,
} from '../../lib/data/forges';
import { teachShippedForges } from '../../lib/data/forges-fixture';
import {
  body,
  counts,
  LIST,
  ready,
  server,
} from '../../lib/data/milestones-page-fixture';
import Branches from './+page.svelte';
import Insights from './insights/+page.svelte';

// Only configuration hides the Forge filter (#6171): with two forges set up and
// every result on one, that forge's pill is shown picked and the other is
// dimmed. With one forge set up there is no group.

const realFetch = window.fetch;

const forget = () => {
  for (const cookie of document.cookie.split(';')) {
    const name = cookie.split('=')[0].trim();
    // biome-ignore lint/suspicious/noDocumentCookie: clearing test state
    if (name) document.cookie = `${name}=; max-age=0; path=/`;
  }
  localStorage.clear();
};

beforeEach(() => {
  forget();
  setUp = undefined;
  window.fetch = (() =>
    Promise.resolve(
      new Response('{}', { status: 404 }),
    )) as unknown as typeof fetch;
});

afterEach(() => {
  window.fetch = realFetch;
  resetDashboardRead();
  resetForgeCapabilities();
  forget();
  history.replaceState(history.state, '', location.pathname + location.search);
});

// Forgejo is shipped but not set up: the read and the list name only GitHub.
const oneForge = () => {
  registerForgeCapabilities([
    { forge: 'github', capabilities: { label: 'GitHub', brandMark: 'github' } },
  ] as never);
  setUp = [{ forge: 'github', readable: true }];
};
let setUp: unknown;

const stamp = new Date().toISOString();

const read = () =>
  settleDashboardRead({
    generatedAt: stamp,
    forges: [],
    repos: [],
    issues: [],
    pullRequests: [
      {
        forge: 'github',
        repo: 'acme/app',
        number: 1,
        title: 'A change',
        url: 'https://example.test/1',
        author: 'somebody',
        labels: [],
        createdAt: stamp,
        updatedAt: stamp,
        ci: 'success',
      },
    ],
    firstRefreshDone: true,
    mainBranches: {
      generatedAt: stamp,
      forges: [],
      branches: [
        {
          forge: 'github',
          fullName: 'acme/app',
          url: 'https://example.test/acme/app',
          branch: 'main',
          status: 'passed',
          commit: {
            sha: 'd98f3c2',
            subject: 'fix: a change',
            author: 'somebody',
            committedAt: stamp,
          },
          failingJobs: [],
          finishedAt: stamp,
          durationSeconds: 60,
          runUrl: 'https://example.test/acme/app/actions/runs/1',
          staleSince: null,
        },
      ],
    },
  } as never);

const pages = [
  {
    name: 'Branches',
    open: async () => {
      read();
      await render(Branches);
      await expect
        .poll(
          () =>
            document.querySelectorAll('[data-testid="main-branch-row"]').length,
        )
        .toBe(1);
    },
  },
  {
    name: 'Insights',
    open: async () => {
      history.replaceState(history.state, '', '#pull-requests');
      read();
      await render(Insights);
      await expect
        .element(page.getByRole('combobox', { name: 'Filter by title' }))
        .toBeInTheDocument();
    },
  },
  {
    name: 'Milestones',
    open: async () => {
      const rows = LIST.filter((m) => m.forge === 'github');
      const n = rows.length;
      window.fetch = server(() =>
        body(rows, {
          ...(setUp ? { forges: setUp } : {}),
          counts: counts({ forge: { all: n, github: n } }),
        }),
      );
      await render(MilestonesPage);
      await expect.element(ready()).toBeVisible();
    },
  },
];

const group = () => page.getByRole('radiogroup', { name: 'Forge' });
const radio = (name: RegExp) => group().getByRole('radio', { name });

for (const { name, open } of pages) {
  for (const width of [390, 1280]) {
    test(`${name} shows the one forge with results, picked, at ${width}px`, async () => {
      teachShippedForges();
      await page.viewport(width, 900);
      await open();
      // On a phone the groups are in the Filters sheet.
      if (width === 390)
        await page.getByRole('button', { name: /^Filters/ }).click();

      await expect.element(radio(/^GitHub/)).toBeChecked();
      await expect.element(radio(/^All/)).not.toBeInTheDocument();
      await expect.element(radio(/^Forgejo/)).toBeVisible();
      await expect
        .element(radio(/^Forgejo/))
        .toHaveAttribute('data-no-match', 'true');
      expect(
        radio(/^Forgejo/)
          .element()
          .textContent?.replace(/\s+/g, ' ')
          .trim(),
      ).toBe('Forgejo 0');
      expect(
        radio(/^GitHub/)
          .element()
          .querySelector('svg.forge-mark'),
      ).not.toBeNull();
      expect(
        (await axe.run(group().element())).violations.map((v) => v.id),
      ).toEqual([]);
      expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
    });
  }

  test(`${name} has no Forge group with one forge set up`, async () => {
    oneForge();
    await page.viewport(1280, 900);
    await open();
    await expect.element(group()).not.toBeInTheDocument();
  });
}
