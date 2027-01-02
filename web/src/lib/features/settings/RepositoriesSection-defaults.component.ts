import axe from 'axe-core';
import { afterEach, expect, test, vi } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import {
  resetDashboardRead,
  settleDashboardRead,
} from '../../data/dashboard-read.svelte.js';
import { resetForgeCapabilities } from '../../data/forges';
import { teachShippedForges } from '../../data/forges-fixture.js';
import RepositoriesSection from './RepositoriesSection.svelte';

// The default for all repos, on Settings, Repositories: the two switches, the
// question they ask first, a row's own setting with its way back, and the
// Setting filter. Who follows and what each line says is repositories.test.ts.
// Ticket #8508.

const repo = (name: string, extra: Record<string, unknown> = {}) => ({
  forge: 'alpha',
  fullName: `owner/${name}`,
  url: `https://example.test/owner/${name}`,
  hasWebhook: true,
  canManageWebhooks: true,
  ignored: false,
  ignoredPRs: false,
  ignoredIssues: false,
  autoUpdateBranch: false,
  rebaseBots: false,
  autoUpdateBranchOwn: false,
  rebaseBotsOwn: false,
  ...extra,
});

const realFetch = window.fetch;
let calls: { path: string; method?: string; body: unknown }[] = [];

function answerWrites(status = 204, gate: Promise<void> = Promise.resolve()) {
  window.fetch = (async (path: string, init: RequestInit) => {
    calls.push({
      path,
      method: init.method,
      body: JSON.parse(String(init.body)),
    });
    await gate;
    return new Response(
      status === 204 ? null : JSON.stringify({ error: 'no room to save' }),
      { status },
    );
  }) as unknown as typeof fetch;
}

async function open(
  repos: Record<string, unknown>[],
  {
    width = 1280,
    theme = 'light',
    defaults = { autoUpdateBranch: false, rebaseBots: false },
    forges = [] as Record<string, unknown>[],
  } = {},
) {
  document.documentElement.setAttribute('data-theme', theme);
  await page.viewport(width, 800);
  answerWrites();
  teachShippedForges();
  settleDashboardRead({
    generatedAt: new Date().toISOString(),
    forges,
    pullRequests: [],
    issues: [],
    repos,
    repoDefaults: defaults,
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

const defaultSwitch = (name: string) =>
  page.getByRole('switch', { name, exact: true });
const state = (name: string) => () =>
  defaultSwitch(name).element().getAttribute('aria-checked');
const toggle = (label: string, name: string) =>
  page.getByRole('button', { name: `${label} on owner/${name}`, exact: true });
const useDefault = (name: string) =>
  page.getByRole('button', {
    name: `Use the default for owner/${name}`,
    exact: true,
  });
const line = () =>
  document.getElementById('repositories-status') as HTMLElement;
const says = (words: string) =>
  expect.poll(() => line().textContent?.trim()).toBe(words);
const ownLines = () =>
  [...document.querySelectorAll('.own-setting')].map((l) =>
    l.textContent?.replace(/\s+/g, ' ').trim(),
  );
const names = () =>
  [...document.querySelectorAll('#repositories-rows .repo-line-name a')].map(
    (a) => a.textContent?.trim(),
  );
const answerConfirm = (yes: boolean) =>
  vi.spyOn(window, 'confirm').mockReturnValue(yes);
const clean = async () =>
  (
    await axe.run(document.body, {
      runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'],
    })
  ).violations.map((v) => `${v.id}: ${v.help}`);

const mixed = () => [
  repo('a'),
  repo('b'),
  repo('kept', { autoUpdateBranchOwn: true }),
  repo('gone', { ignored: true, ignoredPRs: true }),
];

for (const width of [390, 768, 1280]) {
  for (const theme of ['light', 'dark'] as const) {
    test(`${width}px, ${theme}: two switches with their hints and an own line, axe clean`, async () => {
      await open(mixed(), { width, theme });
      for (const [name, hint] of [
        ['Auto-update', 'Updates a pull request that falls behind'],
        ['Rebase bots', 'Dependabot and Renovate pull requests only'],
      ]) {
        await expect.element(defaultSwitch(name)).toBeVisible();
        const described = defaultSwitch(name)
          .element()
          .getAttribute('aria-describedby') as string;
        expect(document.getElementById(described)?.textContent).toContain(hint);
      }
      await expect.element(useDefault('kept')).toBeVisible();
      expect(ownLines()).toEqual([
        'Own setting: auto-update off Use the default',
      ]);
      expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
      if (width <= 760) {
        expect(
          useDefault('kept').element().getBoundingClientRect().height,
        ).toBeGreaterThanOrEqual(44);
      }
      expect(await clean()).toEqual([]);
    });
  }
}

test('asks first with the count of followers, and Cancel changes nothing', async () => {
  await open(mixed());
  const confirm = answerConfirm(false);
  await defaultSwitch('Auto-update').click();
  expect(confirm).toHaveBeenCalledWith(
    'Turn auto-update on for the 2 repos that follow the default?',
  );
  expect(calls).toEqual([]);
  expect(state('Auto-update')()).toBe('false');
  expect(
    toggle('Auto-update', 'a').element().getAttribute('aria-pressed'),
  ).toBe('false');
});

test('the count takes no notice of the filters', async () => {
  await open(mixed());
  const confirm = answerConfirm(false);
  await page.getByRole('searchbox').fill('owner/a');
  await expect.poll(() => names().length).toBe(1);
  await defaultSwitch('Auto-update').click();
  expect(confirm).toHaveBeenCalledWith(
    'Turn auto-update on for the 2 repos that follow the default?',
  );
});

test('saves the default, and the followers take it', async () => {
  await open(mixed());
  answerConfirm(true);
  await defaultSwitch('Auto-update').click();
  await says('Auto-update turned on by default.');
  expect(calls).toEqual([
    {
      path: '/api/v1/repos/defaults',
      method: 'PUT',
      body: { setting: 'autoUpdateBranch', enabled: true },
    },
  ]);
  expect(state('Auto-update')()).toBe('true');
  for (const [name, pressed] of [
    ['a', 'true'],
    ['b', 'true'],
    ['kept', 'false'],
  ]) {
    expect(
      toggle('Auto-update', name).element().getAttribute('aria-pressed'),
    ).toBe(pressed);
  }
});

test('with no follower it saves without asking', async () => {
  await open([repo('kept', { rebaseBotsOwn: true })]);
  const confirm = answerConfirm(true);
  await defaultSwitch('Rebase bots').click();
  await says('Rebase bots turned on by default.');
  expect(confirm).not.toHaveBeenCalled();
});

test('a locked repo is left out of the count and reads off, with no own line', async () => {
  await open([repo('a'), repo('locked', { forge: 'github' })], {
    forges: [{ forge: 'github', blocks: [{ code: 'dependabot_unavailable' }] }],
  });
  const confirm = answerConfirm(true);
  await defaultSwitch('Rebase bots').click();
  expect(confirm).toHaveBeenCalledWith(
    'Turn rebase bots on for the 1 repo that follows the default?',
  );
  await says('Rebase bots turned on by default.');
  expect(
    toggle('Rebase bots', 'locked').element().getAttribute('aria-pressed'),
  ).toBe('false');
  expect(ownLines()).toEqual([]);
});

test('spins while saving, and goes back with the reason when it fails', async () => {
  await open([repo('a')]);
  answerConfirm(true);
  let release = () => {};
  answerWrites(
    500,
    new Promise<void>((resolve) => {
      release = resolve;
    }),
  );
  await defaultSwitch('Auto-update').click();
  await expect
    .poll(() =>
      defaultSwitch('Auto-update').element().getAttribute('aria-busy'),
    )
    .toBe('true');
  release();
  await says("Couldn't turn auto-update on by default: no room to save");
  expect(line().classList.contains('error')).toBe(true);
  expect(state('Auto-update')()).toBe('false');
  expect(defaultSwitch('Auto-update').element().hasAttribute('aria-busy')).toBe(
    false,
  );
});

test('a row pressed away from the default says so, and back again it follows', async () => {
  await open([repo('a'), repo('b')]);
  await toggle('Auto-update', 'a').click();
  await expect
    .poll(ownLines)
    .toEqual(['Own setting: auto-update on Use the default']);
  await toggle('Auto-update', 'a').click();
  await expect.poll(ownLines).toEqual([]);
});

test('Use the default clears each stored choice and keeps focus in the row', async () => {
  await open([
    repo('a', {
      autoUpdateBranch: true,
      autoUpdateBranchOwn: true,
      rebaseBotsOwn: true,
    }),
    repo('b'),
  ]);
  expect(ownLines()).toEqual([
    'Own setting: auto-update on, rebase bots off Use the default',
  ]);
  await useDefault('a').click();
  await says('owner/a now follows the default.');
  expect(calls.map((c) => c.path)).toEqual([
    '/api/v1/repos/auto-update-branch/disable',
    '/api/v1/repos/rebase-bots/disable',
  ]);
  expect(ownLines()).toEqual([]);
  await expect.element(toggle('Auto-update', 'a')).toHaveFocus();
  await expect
    .element(toggle('Auto-update', 'a'))
    .toHaveAttribute('aria-pressed', 'false');
});

test('a failed Use the default says why and keeps the line', async () => {
  await open([repo('a', { autoUpdateBranchOwn: true })]);
  answerWrites(500);
  await useDefault('a').click();
  await says("Couldn't use the default for owner/a: no room to save");
  expect(ownLines()).toHaveLength(1);
});

test('the Setting filter goes by the stored choice', async () => {
  await open(mixed());
  const pill = (name: string) =>
    page
      .getByRole('radiogroup', { name: 'Setting', exact: true })
      .getByRole('radio', { name: new RegExp(`^${name}( \\d+)?$`) });
  await pill('Own').click();
  await expect.poll(names).toEqual(['owner/kept']);
  await pill('Default').click();
  await expect.poll(names).toEqual(['owner/a', 'owner/b']);
});
