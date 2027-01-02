import axe from 'axe-core';
import { type Component, createRawSnippet, mount, unmount } from 'svelte';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { commands, page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import { dashboardBody } from '../../../../tests/dashboard-body-helper';
import generated from '../../../../tests/generated/forge-capabilities.json';
import { resetDashboardRead } from '../../lib/data/dashboard-read.svelte.js';
import { firstRefresh } from '../../lib/data/first-refresh.svelte.js';
import { resetForgeCapabilities } from '../../lib/data/forges';
import { endOfDay } from '../../lib/features/integrations/index.js';
import FIXTURE from '../../lib/settings-page.fixture.json';
import { setTimezoneSetting } from '../../lib/time.svelte.js';
import Layout from './+layout.svelte';
import Account from './account/+page.svelte';
import Settings from './settings/+page.svelte';

// The Settings page inside the real layout, with the app's styles, over a
// stand-in API that keeps what it is sent: the theme control (#352), API tokens
// (#356), a refused Forgejo address (#810), the text sizes (#1135) and the axe
// scans (#1381). What needs the built app or a real server stays in
// tests/settings.spec.ts. Moved from there (#5931).

declare module 'vitest/browser' {
  interface BrowserCommands {
    allowClipboard: () => Promise<void>;
  }
}

const table = generated as { forges: Record<string, object> };
const realFetch = window.fetch;
const WCAG = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];

const github = () => ({
  forge: 'github',
  reachable: true,
  repoCount: 1,
  capabilities: { ...table.forges.github },
});

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

class SilentSource {
  static CONNECTING = 0;
  static OPEN = 1;
  static CLOSED = 2;
  readyState = 0;
  addEventListener() {}
  removeEventListener() {}
  close() {}
}

type Token = { id: string; label: string; expiresAt: string };

// What the stand-in server holds and was sent. A test changes these.
let board: object = {};
let tokens: Token[] = [];
let tokenPosts: { label: string; expiresAt: string }[] = [];
let theme = '';
let puts: { path: string; body: unknown }[] = [];
let refused: object | null = null;
// Holds the theme and settings reads until released. Each answers with what was
// held when it was asked.
let readGate: Promise<void> | null = null;
let readsAsked = 0;
let readsAnswered = 0;
let unstubbed: string[] = [];

const ANSWERS = FIXTURE.answers as Record<string, unknown>;

// What the layout and the pages ask for beside their own data: nothing there.
const QUIET: Record<string, unknown> = {
  '/api/version': { version: 'dev' },
  '/api/v1/status': { phase: 'ready', version: 'dev' },
  '/api/v1/settings/summary': {},
  '/api/v1/settings/filter-state': {},
  '/api/v1/presence': { heartbeatSeconds: 60, idleAfterSeconds: 180 },
  '/api/v1/forge-notifications': { notifications: [] },
  '/api/v1/connections/github/app/unaccepted': { accounts: [] },
};

async function held(body: unknown) {
  if (!readGate) return json(body);
  readsAsked++;
  await readGate;
  readsAnswered++;
  return json(body);
}

function tokenAnswer(path: string, method: string, sent: string) {
  if (method === 'POST') {
    const asked = JSON.parse(sent) as { label: string; expiresAt: string };
    tokenPosts.push(asked);
    const listed = {
      id: `token-${tokenPosts.length}`,
      label: asked.label,
      createdAt: new Date().toISOString(),
      expiresAt: asked.expiresAt,
    };
    tokens.push(listed);
    return json({ ...listed, token: FIXTURE.newToken.token }, 201);
  }
  if (method === 'DELETE') {
    tokens = tokens.filter((t) => !path.endsWith(`/${t.id}`));
    return new Response(null, { status: 204 });
  }
  return json(tokens);
}

function read(path: string) {
  if (path === '/api/v1/settings/theme') return held({ theme });
  if (path === '/api/v1/settings')
    return held({ ...(ANSWERS[path] as object), theme });
  if (path === '/api/v1/dashboard') return json(board);
  if (path in QUIET) return json(QUIET[path]);
  if (path in ANSWERS) return json(ANSWERS[path]);
  if (path === '/api/v1/dashboard/stream/watch')
    return new Response(null, { status: 204 });
  return null;
}

async function answer(path: string, method: string, sent: string) {
  if (path === '/api/v1/tokens' || path.startsWith('/api/v1/tokens/'))
    return tokenAnswer(path, method, sent);
  if (method === 'PUT') {
    puts.push({ path, body: JSON.parse(sent) });
    if (path === '/api/v1/settings/theme') {
      theme = (JSON.parse(sent) as { theme: string }).theme;
      return json({ theme });
    }
    if (path === '/api/v1/settings' && refused) return json(refused, 400);
  }
  const known = method === 'GET' ? read(path) : null;
  if (known) return known;
  if (path === '/api/v1/presence') return json(QUIET[path]);
  unstubbed.push(`${method} ${path}`);
  return json({ error: 'not stubbed' }, 404);
}

const snapshot = (over: object = {}) =>
  dashboardBody({
    generatedAt: new Date().toISOString(),
    readIntervalSeconds: 60,
    forges: [github()],
    pullRequests: [],
    issues: [],
    repos: [],
    hiddenDrafts: 0,
    firstRefreshDone: true,
    ...over,
  });

function forget() {
  resetDashboardRead();
  firstRefresh.done = undefined;
  firstRefresh.settled = false;
  firstRefresh.waited = false;
  firstRefresh.startedAt = undefined;
  setTimezoneSetting('');
  sessionStorage.clear();
  localStorage.clear();
  for (const cookie of document.cookie.split(';')) {
    const name = cookie.split('=')[0].trim();
    // biome-ignore lint/suspicious/noDocumentCookie: clearing test state
    if (name) document.cookie = `${name}=; max-age=0; path=/`;
  }
  document.documentElement.removeAttribute('data-theme');
  history.replaceState(history.state, '', window.location.pathname);
}

beforeEach(async () => {
  forget();
  board = snapshot();
  tokens = [];
  tokenPosts = [];
  theme = '';
  puts = [];
  refused = null;
  readGate = null;
  readsAsked = 0;
  readsAnswered = 0;
  unstubbed = [];
  vi.stubGlobal('EventSource', SilentSource);
  window.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    return answer(
      new URL(url, window.location.origin).pathname,
      init?.method ?? 'GET',
      String(init?.body ?? ''),
    );
  }) as typeof fetch;
  await page.viewport(1280, 720);
});

let mounted: (() => unknown) | undefined;

async function close() {
  await mounted?.();
  mounted = undefined;
}

afterEach(async () => {
  await close();
  window.fetch = realFetch;
  vi.unstubAllGlobals();
  forget();
  resetForgeCapabilities();
  expect(unstubbed, 'requests with no stubbed answer').toEqual([]);
});

// The page inside the layout, as the app assembles it.
async function open(
  Page: Component<Record<string, never>, Record<string, unknown>, string>,
  hash = '',
) {
  await close();
  history.replaceState(history.state, '', `${window.location.pathname}${hash}`);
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
}

const el = <T extends HTMLElement = HTMLElement>(selector: string) => {
  const found = document.querySelector<T>(selector);
  if (!found) throw new Error(`nothing matches ${selector}`);
  return found;
};
const all = (selector: string) => [
  ...document.querySelectorAll<HTMLElement>(selector),
];
const shown = (selector: string) =>
  document.querySelector(selector)?.checkVisibility() ?? false;
const text = (selector: string) =>
  document.querySelector(selector)?.textContent?.replace(/\s+/g, ' ').trim() ??
  '';
const appTheme = () => document.documentElement.getAttribute('data-theme');
const radio = (value: string) =>
  el<HTMLInputElement>(`.theme-segmented input[value="${value}"]`);
// The radio lies over its label, so a click on the option lands on it.
const pick = (value: string) => userEvent.click(radio(value));

// The settings read has been applied once the saved address is in its field.
const loaded = () =>
  expect
    .poll(() => document.querySelector<HTMLInputElement>('#forgejo-url')?.value)
    .toBe('https://forge.example.test');

async function openSettings(group = '') {
  await open(Settings, group && `#${group}`);
  await loaded();
}

describe('theme control (#352)', () => {
  test('defaults to System, with no theme applied', async () => {
    await openSettings('display');
    await expect.poll(() => shown('#display')).toBe(true);

    await expect.poll(() => radio('').checked).toBe(true);
    expect(appTheme()).toBeNull();
  });

  test('choosing Dark applies immediately, with no Save step', async () => {
    await openSettings('display');

    await pick('dark');
    await expect.poll(appTheme).toBe('dark');
    expect(radio('dark').checked).toBe(true);
    await expect
      .poll(() => puts)
      .toEqual([{ path: '/api/v1/settings/theme', body: { theme: 'dark' } }]);
  });

  // #7289: the reads made on load answer with what was saved before the pick,
  // and can arrive after the pick has been saved.
  test('a load still in flight does not undo a choice made during it', async () => {
    let release = () => {};
    readGate = new Promise<void>((resolve) => {
      release = resolve;
    });
    await open(Settings, '#display');
    await expect.poll(() => readsAsked).toBeGreaterThanOrEqual(2);
    await pick('dark');
    await expect.poll(() => theme).toBe('dark');
    release();
    await expect.poll(() => readsAnswered === readsAsked).toBe(true);
    // The settings answer has been applied once its fields are on.
    await expect
      .poll(() => el<HTMLInputElement>('#renovate-rebase-label').disabled)
      .toBe(false);
    await loaded();

    expect(appTheme()).toBe('dark');
    expect(radio('dark').checked).toBe(true);
  });

  test('switching back to Light removes the dark attribute', async () => {
    await openSettings('display');
    await pick('dark');
    await expect.poll(appTheme).toBe('dark');

    await pick('light');
    await expect.poll(appTheme).toBe('light');
  });
});

// That the server refuses it, names the field and stores nothing is
// internal/api/settings_forgejo_url_test.go.
test('a refused Forgejo address shows the answer and focuses the field (#810)', async () => {
  refused = {
    error: 'forgejoUrl must not contain a query string or fragment',
    field: 'forgejoUrl',
  };
  await openSettings('connections');

  await userEvent.fill(el('#forgejo-url'), 'https://git.example.com/?page=1');
  await userEvent.click(el('#save-connections-button'));
  await expect
    .poll(() => puts.map((p) => p.body))
    .toEqual([
      expect.objectContaining({
        forgejoUrl: 'https://git.example.com/?page=1',
      }),
    ]);

  await expect
    .poll(() => text('#connections-status'))
    .toMatch(/must not contain a query string or fragment/);
  await expect.poll(() => document.activeElement?.id).toBe('forgejo-url');
});

const DAY = 24 * 60 * 60 * 1000;
const daysFromNow = (iso: string) =>
  Math.round((new Date(iso).getTime() - Date.now()) / DAY);
// The date field holds a local date, and the app sends the end of that day.
const localDate = (date: Date) => date.toLocaleDateString('en-CA');
const listed = () => all('#api-token-list li');
const submit = () => userEvent.click(el('#token-form button[type="submit"]'));

async function generate() {
  await userEvent.fill(el('#token-label'), 'ci script');
  await submit();
  await expect.poll(() => shown('#token-reveal-field')).toBe(true);
}

describe('API tokens', () => {
  beforeEach(() => openSettings('integrations'));

  test('no tokens yet shows the empty state, not a blank list', async () => {
    await expect.poll(() => shown('#api-token-empty')).toBe(true);
    expect(listed()).toHaveLength(0);
  });

  test('generating a token reveals it once, and lists it without the raw value', async () => {
    await generate();

    await expect
      .poll(() => text('#token-status'))
      .toBe('Generated "ci script".');
    const raw = el<HTMLInputElement>('#token-reveal-value').value;
    expect(raw).toMatch(/^fdb_/);

    await expect.poll(() => listed()[0]?.textContent).toContain('ci script');
    expect(listed()[0].textContent).not.toContain(raw);
    expect(shown('#api-token-empty')).toBe(false);
  });

  describe('expiration (#356)', () => {
    test('30 days is pre-selected, and there is no "never expires" option', async () => {
      const preset = el<HTMLSelectElement>('#token-expiry-preset');
      expect(preset.value).toBe('30');
      expect([...preset.options].map((o) => o.value)).toEqual([
        '7',
        '30',
        '60',
        '90',
        'custom',
      ]);
    });

    test('generating with the default 30-day preset shows an expiration date on the listed token', async () => {
      await userEvent.fill(el('#token-label'), 'ci script');
      await submit();

      await expect.poll(() => listed()[0]?.textContent).toContain('Expires');
      expect(daysFromNow(tokenPosts[0].expiresAt)).toBe(30);
    });

    test('picking a preset other than 30 still creates and lists the token', async () => {
      await userEvent.selectOptions(el('#token-expiry-preset'), '90');
      await generate();

      await expect.poll(listed).toHaveLength(1);
      expect(daysFromNow(tokenPosts[0].expiresAt)).toBe(90);
    });

    test('choosing "Custom date…" reveals a date field capped at 366 days out, and requires a value before submitting', async () => {
      expect(document.querySelector('#token-expiry-custom-date')).toBeNull();

      await userEvent.selectOptions(el('#token-expiry-preset'), 'custom');

      await expect.poll(() => shown('#token-expiry-custom-date')).toBe(true);
      const date = el<HTMLInputElement>('#token-expiry-custom-date');
      expect(date.getAttribute('required')).toBe('');
      // The exact limits are features/integrations/token-expiry.test.ts's. Here:
      // the field has them, and its last day ends inside the server's 366.
      expect(endOfDay(date.min).getTime()).toBeGreaterThan(
        Date.now() + DAY - 1000,
      );
      const left = endOfDay(date.max).getTime() - Date.now();
      expect(left).toBeGreaterThan(364 * DAY);
      expect(left).toBeLessThanOrEqual(366 * DAY);

      await userEvent.fill(el('#token-label'), 'ci script');
      await submit();

      // The native date input's own required attribute blocks the submit: no
      // request goes out.
      expect(date.validity.valueMissing).toBe(true);
      expect(tokenPosts).toEqual([]);
      expect(shown('#token-reveal-field')).toBe(false);
    });

    test('a custom date within range creates and lists the token', async () => {
      await userEvent.selectOptions(el('#token-expiry-preset'), 'custom');
      const inTwoWeeks = localDate(new Date(Date.now() + 14 * DAY));
      await userEvent.fill(el('#token-expiry-custom-date'), inTwoWeeks);
      await generate();

      await expect.poll(() => listed()[0]?.textContent).toContain('Expires');
      expect(localDate(new Date(tokenPosts[0].expiresAt))).toBe(inTwoWeeks);
    });
  });

  // That a revoked token stops authenticating, and that a live one does, is
  // the server's: internal/api/tokens_test.go, the Bearer and Delete tests.
  test('revoking a token removes it from the list', async () => {
    await generate();
    await expect.poll(listed).toHaveLength(1);

    await userEvent.click(el('#api-token-list button.btn-remove'));

    await expect.poll(() => text('#token-status')).toBe('Revoked.');
    await expect.poll(listed).toHaveLength(0);
    await expect.poll(() => shown('#api-token-empty')).toBe(true);
  });

  test('copying the revealed token confirms it in the token status line', async () => {
    await commands.allowClipboard();
    await generate();

    const copy = page.getByRole('button', { name: 'Copy token', exact: true });
    await expect.element(copy).toHaveTextContent('Copy token');
    await userEvent.click(copy);

    await expect.poll(() => text('#token-status')).toBe('Copied.');
    expect(await navigator.clipboard.readText()).toBe(
      el<HTMLInputElement>('#token-reveal-value').value,
    );
  });
});

async function violations() {
  const result = await axe.run(document.body, {
    runOnly: WCAG,
  });
  return result.violations.map((v) => `${v.id}: ${v.help}`);
}

test('has no axe-core violations at desktop width', async () => {
  await openSettings();

  expect(await violations()).toEqual([]);
});

// One scan for the whole Integrations group (#1381): a freshly revealed token
// that is also listed, and the custom expiry date field.
test('has no axe-core violations on Integrations with every section populated', async () => {
  board = snapshot({
    forges: [],
    repos: [
      { forge: 'github', fullName: 'alrayyes/a', hasWebhook: true },
      { forge: 'github', fullName: 'alrayyes/b', hasWebhook: false },
      { forge: 'forgejo', fullName: 'alrayyes/c', hasWebhook: false },
    ],
  });
  await openSettings('integrations');

  await generate();
  await expect.poll(listed).toHaveLength(1);

  await userEvent.selectOptions(el('#token-expiry-preset'), 'custom');
  await expect.poll(() => shown('#token-expiry-custom-date')).toBe(true);

  expect(await violations()).toEqual([]);
});

test('has no axe-core violations and no horizontal scroll at phone width', async () => {
  await page.viewport(390, 844);
  await openSettings();

  expect(await violations()).toEqual([]);
  expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(
    document.documentElement.clientWidth,
  );
});

function smallText(): string[] {
  const found: string[] = [];
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const parent = node.parentElement;
    if (!parent || !node.textContent?.trim()) continue;
    // The nav's count pills are numbers in a small pill (aria-hidden: the
    // link's name says them), not running text.
    if (parent.closest('script, style, [hidden], .nav-pills')) continue;
    if (!parent.checkVisibility()) continue;
    const size = getComputedStyle(parent).fontSize;
    if (Number.parseFloat(size) < 12)
      found.push(`${parent.tagName.toLowerCase()}.${parent.className} ${size}`);
  }
  return found;
}

// #1135: Lighthouse fails the page when under 60% of its text is 12px or
// larger, and settings was at 43%. Nothing visible may be under 12px.
test('no visible text on the page is under 12px', async () => {
  // With counts on the nav, so the pills (11px, on a phone 10px) are in the
  // page the check reads, and the exemption above is what lets them pass.
  // tests/nav-counts-helper.ts imports Playwright, so the counts are built
  // here.
  const page = (total: number, failed = 0) => ({
    total,
    failed,
    queued: 0,
    awaitingApproval: 0,
    behindBase: 0,
    inConflict: 0,
  });
  const navCounts = {
    pullRequests: page(27, 5),
    issues: { total: 9 },
    releases: page(2),
    bots: page(14, 1),
  };
  board = snapshot({
    navCounts,
    countsByKind: {
      regular: navCounts.pullRequests,
      release: navCounts.releases,
      dependency: navCounts.bots,
      issues: navCounts.issues,
      leakedSecrets: 0,
      needsYou: { total: 0, urgent: 0, unread: [] },
    },
    mainBranches: {
      generatedAt: new Date().toISOString(),
      forges: [github()],
      branches: Array.from({ length: 12 }, (_, i) => ({
        forge: 'github',
        fullName: `acme/repo-${i}`,
        url: `https://github.com/acme/repo-${i}`,
        branch: 'main',
        status: i < 3 ? 'failed' : 'passed',
        commit: null,
        failingJobs: [],
        queuedOnly: false,
        finishedAt: null,
        durationSeconds: null,
        runUrl: '',
        checks: { passed: 0, skipped: 0, running: 0, waiting: 0, failed: 0 },
        latestRelease: null,
        staleSince: null,
      })),
    },
  });
  for (const group of ['display', 'connections', 'behaviour', 'integrations']) {
    await openSettings(group);
    await expect.poll(() => shown('.app-nav .nav-pills')).toBe(true);
    await expect.poll(() => shown(`#${group}`)).toBe(true);
    await expect.poll(smallText, { message: group }).toEqual([]);
  }
  await open(Account);
  await expect.poll(() => all('#passkey-list li')).toHaveLength(1);
  await expect.poll(smallText, { message: 'account' }).toEqual([]);
});
