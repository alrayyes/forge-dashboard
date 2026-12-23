import axe from 'axe-core';
import { tick } from 'svelte';
import { afterEach, expect, test, vi } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import {
  resetDashboardRead,
  settleDashboardRead,
} from './dashboard-read.svelte.js';
import RepositoriesSection from './RepositoriesSection.svelte';

// The Auto-update message on Settings, Repositories uses the page's own words
// ("Auto-update turned on for <repo>."), not the forge API's. A bulk run says
// what happened in one summary, and names any repo it couldn't change and why.
// Moved from tests/settings-repositories-auto-update-message.spec.ts (#5931),
// with the section in the card the Settings page gives it. Ticket #4856.

const row = (name: string) => ({
  forge: 'alpha',
  fullName: `example/${name}`,
  url: `https://example.test/example/${name}`,
  hasWebhook: true,
  canManageWebhooks: true,
  ignored: false,
  ignoredPRs: false,
  ignoredIssues: false,
  autoUpdateBranch: false,
  rebaseBots: false,
});
const REPOS = () => ['one', 'two', 'three'].map(row);
const LONG_REASON =
  'the forge refused the change because the branch protection rules on this repository do not allow it';

const realFetch = window.fetch;
let posts: string[] = [];

// A write to a failing repo answers 400 with the reason, or with no JSON at
// all when the reason is null; the rest answer 204.
function answerWrites(failing: string[], reason: string | null) {
  window.fetch = ((path: string, init: RequestInit) => {
    posts.push(path);
    const { fullName } = JSON.parse(String(init.body));
    if (!failing.includes(fullName))
      return Promise.resolve(new Response(null, { status: 204 }));
    return Promise.resolve(
      new Response(
        reason === null ? 'not json' : JSON.stringify({ error: reason }),
        { status: 400 },
      ),
    );
  }) as unknown as typeof fetch;
}

async function open(
  width: number,
  theme: 'light' | 'dark',
  {
    failing = [] as string[],
    repos = REPOS(),
    reason = 'the forge refused the change' as string | null,
  } = {},
) {
  document.documentElement.setAttribute('data-theme', theme);
  await page.viewport(width, 800);
  answerWrites(failing, reason);
  vi.spyOn(window, 'confirm').mockReturnValue(true);
  settleDashboardRead({
    generatedAt: new Date().toISOString(),
    forges: [],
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
  posts = [];
  vi.restoreAllMocks();
  resetDashboardRead();
  document.documentElement.removeAttribute('data-theme');
});

const line = () =>
  document.getElementById('repositories-status') as HTMLElement;
const text = () => line().textContent?.trim();
const says = (words: string) => expect.poll(text).toBe(words);
const press = (name: string) =>
  page.getByRole('button', { name, exact: true }).click();
const clean = async () =>
  (
    await axe.run(document.body, {
      runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'],
    })
  ).violations.map((v) => `${v.id}: ${v.help}`);
const sideways = () =>
  document.documentElement.scrollWidth - document.documentElement.clientWidth;

for (const width of [390, 1280]) {
  for (const theme of ['light', 'dark'] as const) {
    const at = `${width}px, ${theme}`;

    test(`${at}: toggling one row says on, then off, in the page words`, async () => {
      await open(width, theme);
      await press('Auto-update on example/one');
      await says('Auto-update turned on for example/one.');
      expect(await clean()).toEqual([]);
      await press('Auto-update on example/one');
      await says('Auto-update turned off for example/one.');
      expect(posts).toEqual([
        '/api/v1/repos/auto-update-branch/enable',
        '/api/v1/repos/auto-update-branch/disable',
      ]);
    });

    test(`${at}: a bulk run with one repo that cannot change gives one summary`, async () => {
      await open(width, theme, { failing: ['example/two'] });
      await press('Turn on auto-update for 3 repos');
      await says(
        'Auto-update turned on for 2 of 3 repos. 1 skipped: example/two (the forge refused the change).',
      );
      expect(line().classList.contains('error')).toBe(true);
      expect(await clean()).toEqual([]);
    });

    test(`${at}: a bulk run on one repo names it, with no "all" or "of"`, async () => {
      await open(width, theme, { repos: [row('one')] });
      await press('Turn on auto-update for 1 repo');
      await says('Auto-update turned on for example/one.');
    });

    test(`${at}: a failed bulk run on one repo reads like a single failure`, async () => {
      await open(width, theme, {
        failing: ['example/one'],
        repos: [row('one')],
      });
      await press('Turn on auto-update for 1 repo');
      await says(
        "Couldn't turn auto-update on for example/one: the forge refused the change",
      );
    });

    test(`${at}: a failure with no message says the server refused, with its status`, async () => {
      await open(width, theme, {
        failing: ['example/one'],
        repos: [row('one')],
        reason: null,
      });
      await press('Turn on auto-update for 1 repo');
      await says(
        "Couldn't turn auto-update on for example/one: the server refused the change (status 400)",
      );
    });

    test(`${at}: a long reason on one repo is trimmed by code points`, async () => {
      await open(width, theme, {
        failing: ['example/one'],
        repos: [row('one')],
        reason: '\u{1F600}'.repeat(100),
      });
      await press('Turn on auto-update for 1 repo');
      await says(
        `Couldn't turn auto-update on for example/one: ${'\u{1F600}'.repeat(79)}…`,
      );
      expect(text()).not.toMatch(
        /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/,
      );
    });

    test(`${at}: one long unbroken token wraps instead of scrolling`, async () => {
      const long = 'x'.repeat(120);
      await open(width, theme, {
        failing: [`example/${long}`],
        repos: [row(long)],
        reason: 'refused',
      });
      await press('Turn on auto-update for 1 repo');
      await expect.poll(text).toContain(long);
      expect(line().scrollWidth).toBeLessThanOrEqual(line().clientWidth);
      // A flex or grid parent that grew with the token would widen the element
      // too, so on a phone also check the page doesn't scroll sideways. (The
      // repo table's own long name widens a desktop page.)
      if (width === 390) expect(sideways()).toBeLessThanOrEqual(0);
    });

    test(`${at}: many skipped repos are capped, with long reasons trimmed and no sideways scroll`, async () => {
      const names = ['a', 'b', 'c', 'd', 'e'];
      await open(width, theme, {
        failing: names.map((n) => `example/${n}`),
        repos: names.map(row),
        reason: LONG_REASON,
      });
      await press('Turn on auto-update for 5 repos');
      await expect.poll(text).toContain('0 of 5 repos. 5 skipped:');
      expect(text()).toContain('and 2 more.');
      expect(text()).not.toContain('example/d');
      expect(text()).not.toContain(LONG_REASON);
      expect(text()).toContain('…)');
      expect(sideways()).toBeLessThanOrEqual(0);
      expect(await clean()).toEqual([]);
    });

    test(`${at}: a bulk run that changes everything says so once`, async () => {
      await open(width, theme);
      await press('Turn on auto-update for 3 repos');
      await says('Auto-update turned on for all 3 repos.');
      expect(line().classList.contains('error')).toBe(false);
    });
  }
}

test('the message is a polite live region', async () => {
  await open(1280, 'light');
  expect(line().getAttribute('role')).toBe('status');
  expect(line().getAttribute('aria-live')).toBe('polite');
});

// A poll that arrives while a person's save or bulk run is going waits and is
// taken when it ends, so it can't swap the rows under them; and one read
// before the save landed can't flip the toggled row back (#6201).

const rows = () => document.getElementById('repositories-rows')?.textContent;
const answer = (repos: ReturnType<typeof REPOS>) =>
  settleDashboardRead({
    generatedAt: new Date().toISOString(),
    forges: [],
    pullRequests: [],
    issues: [],
    repos,
    firstRefreshDone: true,
  } as never);
// Writes wait until `release` is called; `entered` settles once a write has
// reached the gate, so a test never guesses when the click got there.
function gateWrites() {
  let release = () => {};
  let enter = () => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const entered = new Promise<void>((resolve) => {
    enter = resolve;
  });
  window.fetch = (async () => {
    enter();
    await gate;
    return new Response(null, { status: 204 });
  }) as unknown as typeof fetch;
  return { release, entered };
}
const on = (name: string) =>
  [
    ...document.querySelectorAll(
      `[aria-label="Auto-update on example/${name}"]`,
    ),
  ]
    .map((el) => el.getAttribute('aria-pressed'))
    .find((v) => v !== null);

for (const width of [390, 768, 1280]) {
  test(`${width}px: a poll during a save waits, then is taken`, async () => {
    await open(width, 'light');
    const { release, entered } = gateWrites();
    const pressing = press('Auto-update on example/one').then(() => true);
    await entered;
    answer([...REPOS(), row('four')]);
    await tick();
    expect(rows()).not.toContain('example/four');
    release();
    await pressing;
    await expect.poll(rows).toContain('example/four');
    expect(await clean()).toEqual([]);
  });

  test(`${width}px: a poll during a bulk run waits, then is taken`, async () => {
    await open(width, 'light');
    const { release, entered } = gateWrites();
    const pressing = press('Turn on auto-update for 3 repos').then(() => true);
    await entered;
    answer([...REPOS(), row('four')]);
    await tick();
    expect(rows()).not.toContain('example/four');
    release();
    await pressing;
    await expect.poll(rows).toContain('example/four');
    expect(await clean()).toEqual([]);
  });

  test(`${width}px: an answer read before the save does not flip the row back`, async () => {
    await open(width, 'light');
    await press('Auto-update on example/one');
    await says('Auto-update turned on for example/one.');
    // Read before the save landed: one still off.
    answer(REPOS());
    await tick();
    expect(on('one')).toBe('true');
    // The next answer is the server's word.
    answer(REPOS());
    await expect.poll(() => on('one')).toBe('false');
    expect(await clean()).toEqual([]);
  });
}
