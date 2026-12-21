import axe from 'axe-core';
import { afterEach, expect, test, vi } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import {
  resetDashboardRead,
  settleDashboardRead,
} from './dashboard-read.svelte.js';
import { resetForgeCapabilities } from './forges';
import { teachShippedForges } from './forges-fixture';
import RepositoriesSection from './RepositoriesSection.svelte';

// The Rebase bots switch on Settings, Repositories: one row, the header's bulk
// buttons, the one-line summary of a partial failure, and the lock a GitHub App
// with no linked account puts on a GitHub repo. Moved whole from
// tests/settings-repositories-rebase-bots.spec.ts (#5931): the page only
// reads the dashboard and posts to /api/v1/repos/rebase-bots, so the section
// in the card the Settings page gives it proves the same things.

const LOCK_TEXT =
  'Dependabot ignores commands from a GitHub App. Connect your GitHub account in Settings to send them as you.';

const repo = (name: string, extra: Record<string, unknown> = {}) => ({
  forge: 'github',
  fullName: `alrayyes/${name}`,
  url: `https://example.test/alrayyes/${name}`,
  hasWebhook: true,
  canManageWebhooks: true,
  ignored: false,
  ignoredPRs: false,
  ignoredIssues: false,
  autoUpdateBranch: false,
  rebaseBots: false,
  ...extra,
});

const BLOCK = {
  code: 'dependabot_unavailable',
  message: 'Dependabot ignores GitHub Apps',
};

const forge = (name: string, extra: Record<string, unknown> = {}) => ({
  forge: name,
  reachable: true,
  repoCount: 1,
  ...extra,
});

const realFetch = window.fetch;
let calls: { path: string; body: { forge: string; fullName: string } }[] = [];

// Every write answers 204, except for the repos named, which answer 500 with
// the reason the server gives.
function answerWrites(failing: string[] = []) {
  window.fetch = ((path: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body));
    calls.push({ path, body });
    if (!failing.includes(body.fullName))
      return Promise.resolve(new Response(null, { status: 204 }));
    return Promise.resolve(
      new Response(JSON.stringify({ error: 'could not save' }), {
        status: 500,
      }),
    );
  }) as unknown as typeof fetch;
}

async function open(
  width: number,
  theme: 'light' | 'dark',
  repos: Record<string, unknown>[],
  { forges = [] as Record<string, unknown>[], failing = [] as string[] } = {},
) {
  document.documentElement.setAttribute('data-theme', theme);
  await page.viewport(width, 800);
  answerWrites(failing);
  // The lock's words name the forge, which the page learns from the server.
  teachShippedForges();
  vi.spyOn(window, 'confirm').mockReturnValue(true);
  settleDashboardRead({
    generatedAt: new Date().toISOString(),
    forges,
    pullRequests: [],
    issues: [],
    repos,
    firstRefreshDone: true,
    // The schema's required fields the section never reads.
  } as never);
  const wrap = document.body.appendChild(document.createElement('div'));
  wrap.className = 'wrap';
  const card = wrap.appendChild(document.createElement('div'));
  card.className = 'card';
  await render(RepositoriesSection, { target: card });
  await document.fonts.ready;
  await expect
    .poll(() => document.querySelector('#repositories-rows tr'))
    .not.toBeNull();
}

afterEach(() => {
  window.fetch = realFetch;
  calls = [];
  vi.restoreAllMocks();
  resetDashboardRead();
  resetForgeCapabilities();
  document.documentElement.removeAttribute('data-theme');
});

const status = () =>
  document.getElementById('repositories-status') as HTMLElement;
const says = (words: string) =>
  expect.poll(() => status().textContent?.trim()).toBe(words);
const press = (name: string, pressed?: boolean) =>
  page.getByRole('button', { name, exact: true, pressed }).click();
const toggle = (name: string, pressed?: boolean) =>
  page.getByRole('button', {
    name: `Rebase bots on alrayyes/${name}`,
    exact: true,
    pressed,
  });
const clean = async () =>
  (
    await axe.run(document.body, {
      runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'],
    })
  ).violations.map((v) => `${v.id}: ${v.help}`);

for (const width of [390, 1280]) {
  for (const theme of ['light', 'dark'] as const) {
    const at = `${width}px, ${theme}`;

    test(`${at}: switching a repo on and off calls the endpoints and says so`, async () => {
      await open(width, theme, [repo('a')]);
      expect(await clean()).toEqual([]);
      await press('Rebase bots on alrayyes/a');
      await expect.element(toggle('a', true)).toBeVisible();
      await says('Rebase bots on for alrayyes/a.');
      expect(await clean()).toEqual([]);

      await press('Rebase bots on alrayyes/a', true);
      await expect.element(toggle('a', false)).toBeVisible();
      expect(calls).toEqual([
        {
          path: '/api/v1/repos/rebase-bots/enable',
          body: { forge: 'github', fullName: 'alrayyes/a' },
        },
        {
          path: '/api/v1/repos/rebase-bots/disable',
          body: { forge: 'github', fullName: 'alrayyes/a' },
        },
      ]);
    });

    test(`${at}: the header buttons switch every repo that needs it`, async () => {
      await open(width, theme, [
        repo('a'),
        repo('b'),
        repo('c', { rebaseBots: true }),
      ]);
      await press('Rebase bots on for 2 repos');
      await says('Rebase bots on for all 2 repos.');
      await expect
        .element(
          page.getByRole('button', {
            name: 'Rebase bots off for 3 repos',
            exact: true,
          }),
        )
        .toBeVisible();
    });

    test(`${at}: a one-repo header run names the repo, with no "all"`, async () => {
      await open(width, theme, [repo('a')]);
      await press('Rebase bots on for 1 repo');
      await says('Rebase bots on for alrayyes/a.');
    });

    test(`${at}: a partial failure gives one summary naming the skipped repo`, async () => {
      await open(width, theme, [repo('a'), repo('b')], {
        failing: ['alrayyes/b'],
      });
      await press('Rebase bots on for 2 repos');
      await says(
        'Rebase bots on for 1 of 2 repos. 1 skipped: alrayyes/b (could not save).',
      );
    });

    test(`${at}: the header button skips a repo whose forge is locked`, async () => {
      await open(width, theme, [repo('a'), repo('b', { forge: 'forgejo' })], {
        forges: [forge('github', { blocks: [BLOCK] }), forge('forgejo')],
      });
      await press('Rebase bots on for 1 repo');
      await expect
        .element(
          page.getByRole('button', {
            name: 'Rebase bots off for 1 repo',
            exact: true,
          }),
        )
        .toBeVisible();
      expect(calls.map((c) => c.body)).toEqual([
        { forge: 'forgejo', fullName: 'alrayyes/b' },
      ]);
    });

    test(`${at}: a GitHub App with no token or linked account greys the switch and says why`, async () => {
      await open(width, theme, [repo('a')], {
        forges: [forge('github', { blocks: [BLOCK] })],
      });
      const row = document.querySelector('#repositories-rows tr') as Element;
      await expect.element(toggle('a')).toBeDisabled();
      expect(row.textContent).toContain(LOCK_TEXT);
      // The tooltip says it is locked, not that a press turns it on.
      expect(
        row
          .querySelector(
            '.repo-control:has([aria-label="Rebase bots on alrayyes/a"])',
          )
          ?.getAttribute('data-tip'),
      ).toBe('Rebase bots: off, locked. The reason is below');
      expect(
        document.querySelectorAll('[aria-label^="Rebase bots on for"]'),
      ).toHaveLength(0);
      expect(await clean()).toEqual([]);
    });

    test(`${at}: an unreachable forge still locks it, and an unknown code never does`, async () => {
      await open(width, theme, [repo('a'), repo('b', { forge: 'forgejo' })], {
        forges: [
          forge('github', { reachable: false, blocks: [BLOCK] }),
          forge('forgejo', {
            blocks: [{ code: 'something_new', message: 'ignore me' }],
          }),
        ],
      });
      await expect.element(toggle('a')).toBeDisabled();
      await expect.element(toggle('b')).toBeEnabled();
      expect(await clean()).toEqual([]);
    });
  }
}
