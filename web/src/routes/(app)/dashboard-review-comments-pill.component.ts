import axe from 'axe-core';
import { type Component, createRawSnippet, mount, unmount } from 'svelte';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { cdp, page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import { resetDashboardRead } from '#lib/data/dashboard-read.svelte.js';
import { detailsCache } from '#lib/data/details-cache.js';
import { firstRefresh } from '#lib/data/first-refresh.svelte.js';
import { resetForgeCapabilities } from '#lib/data/forges.js';
import { teachShippedForges } from '#lib/data/forges-fixture.js';
import { body as releasesBody } from '#lib/data/releases-fixture.js';
import { kindFor, statusFor } from '../../../../tests/allowed-actions-stand-in';
import { dashboardBody } from '../../../../tests/dashboard-body-helper';
import generated from '../../../../tests/generated/forge-capabilities.json';
import Layout from './+layout.svelte';
import PullRequests from './pull-requests/+page.svelte';

// #1335: every pull request row says how many review comments it has and how
// many review threads are still open. The server counts them (`reviewComments`,
// `unresolvedThreads`, #1360); the page only reads them. Zero draws nothing,
// and a forge that can't say which threads are open (`unresolvedThreads`
// null, Forgejo) shows the count without the amber state.
// https://github.com/alrayyes/forge-dashboard/issues/1335
// The real Pull requests page is mounted inside the real layout, with the
// app's styles, over a stand-in API. Moved whole from
// tests/review-comments-pill.spec.ts (#5931): the pill only reads.

const AXE_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];
const table = generated as { forges: Record<string, object> };
const realFetch = window.fetch;

function makePR(number: number, overrides: Record<string, unknown> = {}) {
  return {
    forge: 'github',
    repo: 'alrayyes/forge-dashboard',
    number,
    title: `Pull request ${number}`,
    url: `https://example.com/pull/${number}`,
    author: 'claude',
    draft: false,
    ci: 'success',
    labels: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date(Date.now() - (100 - number) * 1000).toISOString(),
    mergeStatus: 'mergeable',
    allowedActions: [{ action: 'merge' }, { action: 'close' }],
    reviewComments: 0,
    unresolvedThreads: 0,
    ...overrides,
  };
}

const PRS = [
  makePR(7, { title: 'None', reviewComments: 0, unresolvedThreads: 0 }),
  makePR(6, { title: 'Resolved', reviewComments: 7, unresolvedThreads: 0 }),
  makePR(5, {
    title: 'Open',
    reviewComments: 7,
    unresolvedThreads: 2,
    lastCommentAt: new Date(Date.now() - 2 * 3600_000).toISOString(),
  }),
  makePR(4, { title: 'Busy', reviewComments: 128, unresolvedThreads: 24 }),
  makePR(3, {
    title: 'Forgejo',
    forge: 'forgejo',
    repo: 'ryan/infra',
    url: 'https://git.example.com/ryan/infra/pulls/3',
    reviewComments: 4,
    unresolvedThreads: null,
  }),
  makePR(2, { title: 'Old server', reviewComments: undefined }),
  makePR(1, { title: 'Single', reviewComments: 1, unresolvedThreads: 1 }),
  makePR(10, {
    title: 'Mixed',
    reviewComments: 1,
    conversationComments: 2,
    unresolvedThreads: 0,
  }),
  makePR(11, {
    title: 'Talk only',
    reviewComments: 0,
    conversationComments: 2,
    unresolvedThreads: 0,
  }),
];

const forgeHealth = (forge: 'github' | 'forgejo') => ({
  forge,
  reachable: true,
  repoCount: 1,
  capabilities: { ...table.forges[forge] },
});

// What the server adds to a pull request, as the e2e stand-in did.
const board = () =>
  dashboardBody({
    generatedAt: new Date().toISOString(),
    readIntervalSeconds: 30,
    forges: [forgeHealth('github'), forgeHealth('forgejo')],
    pullRequests: PRS.map((pr) => ({
      ...pr,
      status: statusFor(pr as Parameters<typeof statusFor>[0]),
      kind: kindFor(pr as Parameters<typeof kindFor>[0]),
      outOfDate: false,
    })),
    issues: [],
    repos: [],
    hiddenDrafts: 0,
  });

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

// What the layout and the page ask for.
const bodies: Record<string, () => unknown> = {
  '/api/v1/dashboard': board,
  '/api/v1/auth/session': () => ({
    kind: 'local',
    displayName: 'Somebody',
    username: 'somebody',
  }),
  '/api/v1/status': () => ({ phase: 'ready', version: 'dev' }),
  '/api/version': () => ({ version: 'dev' }),
  '/api/v1/settings/filter-state': () => ({}),
  '/api/v1/settings/theme': () => ({}),
  '/api/v1/settings/summary': () => ({}),
  '/api/v1/settings/timezone': () => ({}),
  '/api/v1/presence': () => ({ heartbeatSeconds: 60, idleAfterSeconds: 180 }),
  '/api/v1/forge-notifications': () => ({ notifications: [] }),
  '/api/v1/releases': () => releasesBody([]),
  '/api/v1/packages': () => ({ packages: [], registryReleases: [] }),
  '/api/v1/secret-alerts': () => ({ alerts: [] }),
  '/api/v1/vulnerability-reports': () => ({ reports: [] }),
  '/api/v1/code-scanning-alerts': () => ({ alerts: [] }),
  '/api/v1/offline-runners': () => ({ runners: [] }),
  '/api/v1/connections/github/app/unaccepted': () => ({ accounts: [] }),
};

let unstubbed: string[] = [];
let mounted: (() => unknown) | undefined;

function forget() {
  resetDashboardRead();
  firstRefresh.done = undefined;
  firstRefresh.settled = false;
  firstRefresh.waited = false;
  firstRefresh.startedAt = undefined;
  detailsCache.clear();
  sessionStorage.clear();
  localStorage.clear();
  // The filters start shut, as on a first visit.
  document.documentElement.removeAttribute('data-filters-open');
  for (const cookie of document.cookie.split(';')) {
    const name = cookie.split('=')[0].trim();
    // biome-ignore lint/suspicious/noDocumentCookie: clearing test state
    if (name) document.cookie = `${name}=; max-age=0; path=/`;
  }
}

const colorScheme = (value: 'light' | 'dark') =>
  cdp().send('Emulation.setEmulatedMedia', {
    features: [{ name: 'prefers-color-scheme', value }],
  });

beforeEach(async () => {
  forget();
  teachShippedForges();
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
  window.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input instanceof Request ? input.url : input);
    const path = new URL(url, window.location.origin).pathname;
    // No server holds these pull requests.
    if (path === '/api/v1/pull-requests/details')
      return json({ error: 'not found' }, 404);
    if (path === '/api/v1/dashboard/stream/watch')
      return new Response(null, { status: 204 });
    const body = bodies[path];
    if (body !== undefined) return json(body());
    unstubbed.push(path);
    return json({ error: 'not stubbed' }, 404);
  }) as typeof fetch;
  await page.viewport(1280, 720);
});

async function close() {
  document.querySelector<HTMLDialogElement>('dialog[open]')?.close();
  await mounted?.();
  mounted = undefined;
}

afterEach(async () => {
  await close();
  window.fetch = realFetch;
  vi.unstubAllGlobals();
  await colorScheme('light');
  forget();
  resetForgeCapabilities();
  expect(unstubbed, 'requests with no stubbed answer').toEqual([]);
  unstubbed = [];
});

const all = (selector: string, root: ParentNode = document) => [
  ...root.querySelectorAll<HTMLElement>(selector),
];
const one = (selector: string, root: ParentNode = document) => {
  const found = root.querySelector<HTMLElement>(selector);
  if (!found) throw new Error(`nothing matches ${selector}`);
  return found;
};

// What a page load does: the page inside the layout, drawn afresh.
async function open(scheme: 'light' | 'dark' = 'light') {
  await close();
  forget();
  await colorScheme(scheme);
  const Page = PullRequests as Component;
  const screen = await render(Layout, {
    children: createRawSnippet(() => ({
      render: () => '<div></div>',
      setup: (target) => {
        const app = mount(Page, { target });
        return () => {
          void unmount(app);
        };
      },
    })),
  });
  mounted = () => screen.unmount();
  await document.fonts.ready;
  await expect.poll(() => all('#pr-rows > .row')).toHaveLength(PRS.length);
}

const words = (el: Element) =>
  (el.textContent ?? '').replace(/\s+/g, ' ').trim();
const row = (title: string) => {
  const wanted = new RegExp(`\\d ${title}$`);
  const found = all('#pr-rows > .row').find((r) =>
    all('.title-text', r).some((t) => wanted.test(words(t))),
  );
  if (!found) throw new Error(`no row titled ${title}`);
  return found;
};
const pills = (title: string) => all('.review-pill', row(title));
const pill = (title: string) =>
  one('.review-pill', row(title)) as HTMLButtonElement;
const shown = (title: string) => words(one('.review-pill-text', pill(title)));
const tipOf = (title: string) => one('[role="tooltip"]', row(title));
const loc = (el: Element) => page.elementLocator(el);
// Playwright's idea of visible: it has a box and is not `visibility: hidden`.
const visible = (el: Element) => {
  const box = el.getBoundingClientRect();
  return (
    box.width > 0 &&
    box.height > 0 &&
    getComputedStyle(el).visibility === 'visible'
  );
};
const violations = async () => {
  const results = await axe.run(document.body, {
    runOnly: { type: 'tag', values: AXE_TAGS },
  });
  return results.violations.map((v) => `${v.id}: ${v.help}`);
};

const scan = async () => expect(await violations()).toEqual([]);

describe('the review comments pill (#1335)', () => {
  test('draws nothing at zero comments, and nothing when the server sends no count', async () => {
    await open();

    expect(pills('None')).toHaveLength(0);
    expect(pills('Old server')).toHaveLength(0);
    expect(words(one('#pr-rows'))).not.toMatch(/\b0 review/);
  });

  test('every thread resolved is a quiet pill with the count, named for what it counts', async () => {
    await open();

    const p = pill('Resolved');
    await expect.poll(() => shown('Resolved')).toBe('7');
    await expect.element(loc(p)).toHaveAccessibleName('7 review comments');
    expect(p.classList.contains('open')).toBe(false);
    expect(all('.dot', p)).toHaveLength(0);
  });

  test('open threads outline it, with an amber dot and the open count (#5892)', async () => {
    await open();

    const p = pill('Open');
    await expect.poll(() => shown('Open')).toBe('2 open');
    await expect
      .element(loc(p))
      .toHaveAccessibleName('7 review comments, 2 unresolved threads');
    expect(p.classList.contains('open')).toBe(true);
    expect(all('.dot', p)).toHaveLength(1);
    const look = (title: string) => {
      const cs = getComputedStyle(pill(title));
      return {
        bg: cs.backgroundColor,
        border: cs.borderTopColor,
        width: cs.borderTopWidth,
      };
    };
    // Open: outlined, no fill. Resolved: neither fill nor visible border.
    const open_ = look('Open');
    const quiet = look('Resolved');
    expect(open_.bg).toBe('rgba(0, 0, 0, 0)');
    expect(open_.width).toBe('1px');
    expect(open_.border).not.toBe('rgba(0, 0, 0, 0)');
    expect(quiet.bg).toBe('rgba(0, 0, 0, 0)');
    expect(quiet.border).toBe('rgba(0, 0, 0, 0)');
  });

  test('the text is the chip text size, with the filter pills icon and dot (#8473)', async () => {
    await open();

    const size = (title: string) => {
      const el = pill(title);
      return {
        font: getComputedStyle(el).fontSize,
        icon: el.querySelector('svg')?.getBoundingClientRect().width,
        dot: el.querySelector('.dot')?.getBoundingClientRect().width,
      };
    };
    expect(size('Open')).toEqual({ font: '12px', icon: 14, dot: 8 });
    expect(size('Resolved').font).toBe('12px');
  });

  test('the pill is 24px drawn on desktop (#8473)', async () => {
    await page.viewport(1280, 800);
    await open();

    for (const title of ['Open', 'Resolved']) {
      expect(pill(title).getBoundingClientRect().height).toBe(24);
    }
  });

  test('a lone comment and a lone open thread read in the singular', async () => {
    await open();

    await expect
      .element(loc(pill('Single')))
      .toHaveAccessibleName('1 review comment, 1 unresolved thread');
  });

  test('conversation comments count with the review comments, under the plain word (#1953)', async () => {
    await open();

    await expect.poll(() => shown('Mixed')).toBe('3');
    await expect.element(loc(pill('Mixed'))).toHaveAccessibleName('3 comments');
  });

  test('a pull request with only conversation comments shows them (#1953)', async () => {
    await open();

    await expect.poll(() => shown('Talk only')).toBe('2');
    await expect
      .element(loc(pill('Talk only')))
      .toHaveAccessibleName('2 comments');
  });

  test('a forge that cannot say which threads are open shows the count and no amber', async () => {
    await open();

    const p = pill('Forgejo');
    await expect.poll(() => shown('Forgejo')).toBe('4');
    await expect.element(loc(p)).toHaveAccessibleName('4 review comments');
    expect(p.classList.contains('open')).toBe(false);
  });

  // https://github.com/alrayyes/forge-dashboard/issues/3744
  test('opens the pull request dialog in place, not the forge, and focus returns to the pill', async () => {
    await open();

    for (const title of ['Open', 'Forgejo', 'Talk only']) {
      const p = pill(title);
      expect(p.tagName).toBe('BUTTON');
      expect(p.hasAttribute('href')).toBe(false);
    }

    const github = pill('Open');
    github.focus();
    const url = location.href;
    await loc(github).click();
    const dialog = page.getByRole('dialog', { name: /^Pull request details/ });
    await expect.element(dialog).toBeVisible();
    expect(dialog.element().textContent).toContain('#5');
    expect(location.href).toBe(url);

    await userEvent.keyboard('{Escape}');
    await expect.poll(() => document.querySelector('dialog[open]')).toBe(null);
    await expect.poll(() => document.activeElement === github).toBe(true);
    expect(getComputedStyle(github).outlineStyle).not.toBe('none');
  });

  test('128 comments and 24 open stay on one line without breaking the row', async () => {
    await open();

    const p = pill('Busy');
    await expect.poll(() => shown('Busy')).toBe('24 open');
    // One client rect per line box of the visible text.
    const range = document.createRange();
    range.selectNodeContents(one('.review-pill-text', p));
    expect(range.getClientRects().length).toBe(1);
    expect(visible(p)).toBe(true);
  });

  test('has no axe-core violations in both themes, at 1280 and 390', async () => {
    for (const [scheme, width] of [
      ['light', 1280],
      ['dark', 1280],
      ['light', 390],
      ['dark', 390],
    ] as const) {
      await page.viewport(width, 800);
      await open(scheme);

      expect(visible(pill('Open')), `${scheme} ${width}`).toBe(true);
      const overflow =
        document.documentElement.scrollWidth -
        document.documentElement.clientWidth;
      expect(overflow, `${scheme} ${width}`).toBeLessThanOrEqual(0);

      await scan();
    }
  });

  test('on a 360px phone the pill is a 24px pill with a 44px target, inside the card, with no axe violations', async () => {
    await page.viewport(360, 740);
    await open();

    const p = pill('Busy');
    expect(visible(p)).toBe(true);
    p.scrollIntoView({ block: 'nearest' });
    const box = p.getBoundingClientRect();
    // Drawn 24px; an ::after reaches the 44px target (#8473).
    expect(box.height).toBe(24);
    const cx = box.x + box.width / 2;
    for (const dy of [-9, 24 + 9]) {
      const hit = document.elementFromPoint(cx, box.y + dy)?.className ?? '';
      expect(String(hit)).toContain('review-pill');
    }
    const card = row('Busy').getBoundingClientRect();
    expect(box.x + box.width).toBeLessThanOrEqual(card.x + card.width + 1);

    await scan();
  });
});

// #4539: the pill's tip says when the newest comment was written, from
// `lastCommentAt`. The visible pill and its name don't change, and no comment
// text is involved. Hover shows the native title; keyboard focus shows the tip.
async function focusByKeyboard(target: HTMLElement) {
  target.focus();
  await userEvent.tab({ shift: true });
  await userEvent.tab();
  await expect.poll(() => document.activeElement === target).toBe(true);
}

describe('the comment pill says when the latest comment was written (#4539)', () => {
  test('hover and keyboard focus show the count, then the age, and the description carries it', async () => {
    await open();

    const p = pill('Open');
    const text = '7 review comments, 2 open threads. Last comment 2 hours ago.';
    expect(p.getAttribute('title')).toBe(text);
    expect(visible(tipOf('Open'))).toBe(false);
    await focusByKeyboard(p);
    await expect.poll(() => visible(tipOf('Open'))).toBe(true);
    expect(words(tipOf('Open'))).toBe(text);
    await expect.element(loc(p)).toHaveAccessibleDescription(text);
    // The visible pill and its name are as they were.
    expect(shown('Open')).toBe('2 open');
    await expect
      .element(loc(p))
      .toHaveAccessibleName('7 review comments, 2 unresolved threads');
  });

  test('without a time the tip is the count alone, with no empty or undefined part', async () => {
    await open();

    const p = pill('Forgejo');
    expect(p.getAttribute('title')).toBe('4 review comments.');
    await focusByKeyboard(p);
    await expect.poll(() => words(tipOf('Forgejo'))).toBe('4 review comments.');
    expect(words(row('Forgejo'))).not.toMatch(/undefined|null/);
    await expect
      .element(loc(p))
      .toHaveAccessibleDescription('4 review comments.');
  });

  test('Escape hides the tip and keeps focus on the pill', async () => {
    await open();

    const p = pill('Open');
    await focusByKeyboard(p);
    await expect.poll(() => visible(tipOf('Open'))).toBe(true);
    await userEvent.keyboard('{Escape}');
    await expect.poll(() => visible(tipOf('Open'))).toBe(false);
    expect(document.activeElement).toBe(p);
    expect(all('dialog[open]')).toHaveLength(0);
  });

  for (const width of [360, 390, 1280]) {
    test(`at ${width}px the tip fits the viewport and has no axe violations in both themes`, async () => {
      await page.viewport(width, 800);
      for (const scheme of ['light', 'dark'] as const) {
        await open(scheme);
        const p = pill('Open');
        await focusByKeyboard(p);
        const tip = tipOf('Open');
        await expect.poll(() => visible(tip)).toBe(true);
        const box = tip.getBoundingClientRect();
        expect(box.x, scheme).toBeGreaterThanOrEqual(0);
        expect(box.x + box.width, scheme).toBeLessThanOrEqual(width);

        await scan();
      }
    });
  }
});
