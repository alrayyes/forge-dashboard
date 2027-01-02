import axe from 'axe-core';
import { createRawSnippet, mount, unmount } from 'svelte';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { cdp, page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import { dashboardBody } from '../../../../tests/dashboard-body-helper';
import generated from '../../../../tests/generated/forge-capabilities.json';
import type { Schema } from '../../lib/data/api.js';
import { resetDashboardRead } from '../../lib/data/dashboard-read.svelte.js';
import { firstRefresh } from '../../lib/data/first-refresh.svelte.js';
import { resetForgeCapabilities } from '../../lib/data/forges';
import { resetLeave } from '../../lib/data/settings-leave.js';
import FIXTURE from '../../lib/settings-page.fixture.json';
import Layout from './+layout.svelte';
import Settings from './settings/+page.svelte';

// Connecting a forge from Settings -> Connections (#3951): the real page inside
// the real layout, with the app's styles, over a stand-in API. It covers the
// next step on a card, the way back from an install, what counts as unsaved and
// what a sign-in asks before it discards. A sign-in that leaves and comes back,
// and a disconnect made on Account, stay in tests/settings-connect.spec.ts.
// Moved from there (#5931).

type Settings_ = Schema<'SettingsResponse'>;
type Setup = Schema<'SetupResponse'>;

const realFetch = window.fetch;
const table = generated as { forges: Record<string, object> };
const AXE = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];
const ANSWERS = FIXTURE.answers as Record<string, unknown>;

const linked = {
  refreshed: true,
  github: {
    configured: true,
    installUrl: 'https://github.com/apps/demo/installations/new',
    authorized: true,
    account: 'octo-demo',
    installations: [
      { id: 1, accountLogin: 'octo-demo', saved: true, suspended: false },
    ],
    installationsUnavailable: false,
    repositoryCount: 3,
  },
  forgejo: {
    redirectUri:
      'https://board.example.com/api/v1/connections/forgejo/callback',
    scopes: ['write:repository', 'write:issue', 'read:user'],
    instanceUrl: '',
    clientId: '',
    linked: false,
    account: '',
    repositoryCount: 0,
    reachable: true,
    choices: null,
  },
} as Setup;

const notAuthorized: Setup = {
  ...linked,
  github: {
    ...linked.github,
    authorized: false,
    account: '',
    installations: [],
    repositoryCount: 0,
  },
};

const notInstalled: Setup = {
  ...notAuthorized,
  github: { ...notAuthorized.github, authorized: true, account: 'octo-demo' },
};

const githubLinked: Partial<Settings_> = {
  githubOAuthConfigured: true,
  githubOAuthConnected: true,
  githubLogin: 'octo-demo',
};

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

// What the stand-in server holds and was sent. A test changes these.
let stored: Record<string, unknown> = {};
let setup: Setup = linked;
let setupStatus = 200;
let setupReads = 0;
let settingsReads = 0;
let puts: Record<string, unknown>[] = [];
let signIns: unknown[] = [];
// Holds the answers to one method of the settings until released.
let held: { method: 'GET' | 'PUT'; gate: Promise<void> } | null = null;
let answerPut: () => Response = () => json(stored);
let unstubbed: string[] = [];

function hold(method: 'GET' | 'PUT') {
  let release = () => {};
  held = {
    method,
    gate: new Promise<void>((resolve) => {
      release = resolve;
    }),
  };
  return () => release();
}

const QUIET: Record<string, unknown> = {
  '/api/version': { version: 'dev' },
  '/api/v1/status': { phase: 'ready', version: 'dev' },
  '/api/v1/settings/summary': {},
  '/api/v1/settings/filter-state': {},
  '/api/v1/presence': { heartbeatSeconds: 60, idleAfterSeconds: 180 },
  '/api/v1/forge-notifications': { notifications: [] },
  '/api/v1/connections/github/app/unaccepted': { accounts: [] },
};

async function settingsAnswer(method: string, sent: string) {
  if (method === 'PUT') puts.push(JSON.parse(sent));
  if (held?.method === method) await held.gate;
  if (method === 'GET') {
    settingsReads++;
    return json(stored);
  }
  const body = JSON.parse(sent) as Record<string, unknown>;
  // The server trims an address before it keeps it.
  if (typeof body.forgejoUrl === 'string')
    body.forgejoUrl = body.forgejoUrl.trim();
  stored = { ...stored, ...body };
  return answerPut();
}

async function answer(path: string, method: string, sent: string) {
  if (path === '/api/v1/settings') return settingsAnswer(method, sent);
  if (path === '/api/v1/setup') {
    setupReads++;
    return json(setupStatus === 200 ? setup : {}, setupStatus);
  }
  if (path === '/api/v1/connections/forgejo' && method === 'POST') {
    signIns.push(JSON.parse(sent));
    // A fragment, so following it leaves the test page where it is.
    return json({ authorizeUrl: '#authorize' });
  }
  if (path === '/api/v1/settings/theme') return json({ theme: '' });
  if (path === '/api/v1/tokens') return json([]);
  if (path === '/api/v1/dashboard')
    return json(
      dashboardBody({
        generatedAt: new Date().toISOString(),
        readIntervalSeconds: 60,
        forges: [
          {
            forge: 'github',
            reachable: true,
            repoCount: 1,
            capabilities: { ...table.forges.github },
          },
        ],
        pullRequests: [],
        issues: [],
        repos: [],
        hiddenDrafts: 0,
        firstRefreshDone: true,
      }),
    );
  if (path === '/api/v1/dashboard/stream/watch')
    return new Response(null, { status: 204 });
  if (path === '/api/v1/presence') return json(QUIET[path]);
  if (method === 'GET' && path in QUIET) return json(QUIET[path]);
  if (method === 'GET' && path in ANSWERS) return json(ANSWERS[path]);
  unstubbed.push(`${method} ${path}`);
  return json({ error: 'not stubbed' }, 404);
}

const address = () => window.location.pathname;

function forget() {
  resetDashboardRead();
  resetLeave();
  firstRefresh.done = undefined;
  firstRefresh.settled = false;
  firstRefresh.waited = false;
  firstRefresh.startedAt = undefined;
  sessionStorage.clear();
  localStorage.clear();
  document.documentElement.removeAttribute('data-theme');
  history.replaceState(history.state, '', address());
}

beforeEach(async () => {
  forget();
  stored = { ...(ANSWERS['/api/v1/settings'] as object), forgejoUrl: '' };
  setup = linked;
  setupStatus = 200;
  setupReads = 0;
  settingsReads = 0;
  puts = [];
  signIns = [];
  held = null;
  answerPut = () => json(stored);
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

afterEach(async () => {
  await mounted?.();
  mounted = undefined;
  await cdp().send('Emulation.setEmulatedMedia', { features: [] });
  vi.useRealTimers();
  window.fetch = realFetch;
  vi.unstubAllGlobals();
  forget();
  resetForgeCapabilities();
  expect(unstubbed, 'requests with no stubbed answer').toEqual([]);
});

const scheme = (value: 'light' | 'dark') =>
  cdp().send('Emulation.setEmulatedMedia', {
    features: [{ name: 'prefers-color-scheme', value }],
  });

// The page inside the layout, as the app assembles it. `query` is what a
// sign-in or an install came back with.
async function open(hash = 'connections', query = '') {
  history.replaceState(history.state, '', `${address()}${query}#${hash}`);
  const screen = await render(Layout, {
    children: createRawSnippet(() => ({
      render: () => '<div></div>',
      setup: (target) => {
        const app = mount(Settings, { target });
        return () => {
          void unmount(app);
        };
      },
    })),
  });
  mounted = () => screen.unmount();
  await document.fonts.ready;
}

// The first read is in: the rebase label's field is on from then.
const ready = async () => {
  await expect
    .poll(
      () =>
        document.querySelector<HTMLInputElement>('#renovate-rebase-label')
          ?.disabled,
    )
    .toBe(false);
};

const el = <T extends HTMLElement = HTMLElement>(selector: string) => {
  const found = document.querySelector<T>(selector);
  if (!found) throw new Error(`nothing matches ${selector}`);
  return found;
};
const field = (selector: string) => el<HTMLInputElement>(selector);

const card = (forge: 'GitHub' | 'Forgejo') => {
  const found = [...document.querySelectorAll<HTMLElement>('.card')].find(
    (c) => c.querySelector('h2')?.textContent?.trim() === forge,
  );
  if (!found) throw new Error(`no ${forge} card`);
  return found;
};
const inCard = (forge: 'GitHub' | 'Forgejo') =>
  page.elementLocator(card(forge));
const cardText = (forge: 'GitHub' | 'Forgejo') =>
  card(forge).textContent?.replace(/\s+/g, ' ') ?? '';
const button = (name: string | RegExp) =>
  page.getByRole('button', { name, exact: typeof name === 'string' });
const link = (name: string) => page.getByRole('link', { name, exact: true });

// A group's tab, which changes the hash as the app has it.
const goTo = async (group: 'behaviour' | 'connections') => {
  await userEvent.click(el(`.settings-nav a[href="#${group}"]`));
  await expect.poll(() => el(`#${group}`).checkVisibility()).toBe(true);
};

async function connectForgejo() {
  const forgejo = inCard('Forgejo');
  await forgejo
    .getByLabelText('Instance address')
    .fill('https://git.example.com');
  await forgejo.getByLabelText('Client ID').fill('client-123');
  await forgejo.getByRole('button', { name: 'Connect Forgejo' }).click();
}

const discards = (what: string) =>
  page.getByText(`discards your unsaved changes in ${what}.`, { exact: false });

async function violations() {
  const result = await axe.run(document.body, { runOnly: AXE });
  return result.violations.map((v) => `${v.id}: ${v.help}`);
}
const overflow = () =>
  document.documentElement.scrollWidth - document.documentElement.clientWidth;

// What the step list says is install-steps.component.ts. This is the card in
// the real page: its width, theme and layout.
for (const [width, colors] of [
  [390, 'dark'],
  [390, 'light'],
  [768, 'light'],
  [1280, 'light'],
  [1280, 'dark'],
] as const) {
  test(`the next step on a card without the app installed fits and passes axe, ${width}px ${colors}`, async () => {
    await page.viewport(width, 900);
    await scheme(colors);
    setup = notInstalled;
    Object.assign(stored, githubLinked);
    await open();

    await expect
      .element(
        inCard('GitHub').getByRole('list', { name: 'Setup, step 2 of 2' }),
      )
      .toBeVisible();
    const install = link('Install the app on GitHub');
    await expect.element(install).toBeVisible();
    await ready();
    expect(await violations()).toEqual([]);
    expect(overflow()).toBeLessThanOrEqual(0);

    if (width !== 390) return;
    // The install link is the one solid button and fills the card.
    const a = install.element();
    const box = a.getBoundingClientRect();
    expect(box.height).toBeGreaterThanOrEqual(44);
    expect(box.width).toBeGreaterThanOrEqual(
      (a.parentElement as HTMLElement).getBoundingClientRect().width - 1,
    );
  });
}

// That an install started here comes back with ?install=requested is
// internal/api/connections_github_install_test.go.
test('an install requested from Settings says so there, and Check again finds it', async () => {
  setup = notInstalled;
  Object.assign(stored, githubLinked);
  await open('connections', '?install=requested');

  const notice = page.getByText(
    'Waiting for an organization owner to approve the install. After they approve it, press Check again.',
  );
  await expect.element(notice).toBeVisible();
  // Read once, then dropped, so a reload does not repeat it.
  expect(window.location.search).toBe('');
  expect(window.location.hash).toBe('#connections');
  await ready();
  expect(await violations()).toEqual([]);

  // The owner approves, and Check again finds the installation (#4585).
  setup = {
    ...notInstalled,
    github: {
      ...notInstalled.github,
      installations: [
        { id: 101, accountLogin: 'octo-org', saved: true, suspended: false },
      ],
    },
  };
  await inCard('GitHub').getByRole('button', { name: 'Check again' }).click();
  await expect.element(inCard('GitHub').getByText('octo-org')).toBeVisible();
  await expect.element(notice).not.toBeInTheDocument();
});

// Sign-in, sign-in opt-in and Disconnect are the Account page's (#8451).
for (const width of [390, 1280]) {
  for (const colors of ['light', 'dark'] as const) {
    test(`connected cards say what is read and lead to Account, ${width}px ${colors}`, async () => {
      await page.viewport(width, 900);
      await scheme(colors);
      Object.assign(stored, githubLinked, {
        githubAppInstalled: true,
        forgejoOAuthConnected: true,
        forgejoLogin: 'octo-demo',
        forgejoUrl: 'https://git.example.com',
      });
      await open();

      await expect
        .poll(() => cardText('Forgejo'))
        .toContain('Connected to git.example.com');
      await expect
        .poll(() => cardText('GitHub'))
        .toContain('Linked GitHub account: octo-demo.');
      await expect
        .element(button(/Sign in again|Disconnect|Connect GitHub/))
        .not.toBeInTheDocument();
      await expect
        .element(page.getByRole('checkbox', { name: /Allow signing in/ }))
        .not.toBeInTheDocument();
      await expect
        .element(page.getByRole('textbox', { name: 'Instance URL' }))
        .not.toBeInTheDocument();
      await ready();
      expect(await violations()).toEqual([]);
      expect(overflow()).toBeLessThanOrEqual(0);
      await expect
        .element(
          inCard('GitHub').getByRole('link', { name: 'Manage it in Account' }),
        )
        .toHaveAttribute('href', '/account.html#linked-accounts');
    });
  }
}

test('a sign-in asks before it discards unsaved edits, and saving them ends the asking, 320px', async () => {
  await page.viewport(320, 800);
  await open('behaviour');
  await ready();
  // A pattern not yet added is the Behaviour edit that is still unsaved.
  await userEvent.fill(el('#ignored-pattern'), '^Weekly');
  await goTo('connections');

  await connectForgejo();
  const warning = inCard('Forgejo').getByText(
    'discards your unsaved changes in Behaviour.',
    { exact: false },
  );
  await expect.element(warning).toBeVisible();
  expect(await violations()).toEqual([]);
  expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(320);

  await button('Cancel leaving for Forgejo').click();
  await expect.element(button('Connect Forgejo')).toHaveFocus();
  expect(signIns).toEqual([]);
  await goTo('behaviour');
  expect(field('#ignored-pattern').value).toBe('^Weekly');

  await userEvent.click(el('#ignored-pattern-field button'));
  await expect.poll(() => el('#issues-status').textContent).toBe('Saved.');
  await goTo('connections');
  await button('Connect Forgejo').click();
  await expect.poll(() => window.location.hash).toBe('#authorize');
  expect(signIns).toHaveLength(1);
});

// Saving another Forgejo instance deletes its choices (#5364). Save and the
// page's own read of /api/v1/setup meet only on the whole page.
test('Save asks before another Forgejo instance deletes its choices: Cancel sends nothing, confirming saves', async () => {
  await page.viewport(390, 900);
  setup = {
    ...linked,
    forgejo: {
      ...linked.forgejo,
      choices: { instanceUrl: 'https://git.example.com' },
    },
  } as Setup;
  // The guard against a double click is measured on the clock.
  vi.useFakeTimers({ toFake: ['Date'] });
  await open();
  await ready();
  const input = page.elementLocator(el('#forgejo-url'));
  await input.fill('https://other.example.com');
  const save = () => userEvent.click(el('#save-connections-button'));
  await save();

  await expect
    .element(
      page.getByText(
        'Saving https://other.example.com deletes your Forgejo choices for https://git.example.com',
        { exact: false },
      ),
    )
    .toBeVisible();
  expect(puts).toEqual([]);
  expect(await violations()).toEqual([]);

  await button('Cancel saving').click();
  await expect
    .poll(() => document.activeElement?.id)
    .toBe('save-connections-button');
  await expect.element(input).toHaveValue('https://other.example.com');
  expect(puts).toEqual([]);

  // The same instance, spelled another way, asks nothing.
  await input.fill('HTTPS://Git.Example.com:443/');
  await save();
  await expect.poll(() => puts).toHaveLength(1);
  // The bar goes once that Save has been answered.
  await expect
    .poll(() => document.querySelector('#connections-save-bar'))
    .toBeNull();

  await input.fill('https://other.example.com');
  await save();
  const confirm = button('Save and delete the choices');
  await expect.element(confirm).toBeVisible();
  vi.advanceTimersByTime(500);
  await confirm.click();
  await expect.poll(() => puts).toHaveLength(2);
});

// What the page counts as saved: what a load or a Save leaves unsaved.

test('something typed while the settings load still counts as unsaved', async () => {
  const release = hold('GET');
  await open('behaviour');
  // Filled in by the page's own script, so typing from here on is kept.
  await expect.poll(() => field('#mcp-url').value).toMatch(/^http/);
  await userEvent.fill(el('#ignored-pattern'), '^Weekly');
  release();
  await ready();

  await goTo('connections');
  await connectForgejo();

  await expect.element(discards('Behaviour')).toBeVisible();
  expect(signIns).toEqual([]);
});

test('only what a save sent counts as saved, not what was typed while it ran', async () => {
  const release = hold('PUT');
  await open('behaviour');
  await ready();
  const add = () => userEvent.click(el('#ignored-pattern-field button'));
  await userEvent.fill(el('#ignored-pattern'), '^Weekly');
  await add();
  await expect.poll(() => puts).toHaveLength(1);
  await userEvent.fill(el('#ignored-pattern'), '^Other');
  release();
  await expect.poll(() => el('#issues-status').textContent).toBe('Saved.');
  expect(field('#ignored-pattern').value).toBe('^Other');

  await goTo('connections');
  await connectForgejo();
  await expect.element(discards('Behaviour')).toBeVisible();
  expect(signIns).toEqual([]);
  await button('Cancel leaving for Forgejo').click();

  // Added, so saved: nothing left to discard.
  await goTo('behaviour');
  await add();
  await expect.poll(() => puts).toHaveLength(2);
  await expect.poll(() => el('#issues-status').textContent).toBe('Saved.');
  await goTo('connections');
  await button('Connect Forgejo').click();
  await expect.poll(() => signIns).toHaveLength(1);
});

// The rule is except-typed.test.ts. Only the whole page shows that every field
// a Save's answer can write goes through it.
test('what is typed while a Save runs stays, and counts as unsaved', async () => {
  const release = hold('PUT');
  await open();
  await ready();
  // Trimmed by the server, so its answer differs from what the field holds.
  await userEvent.fill(el('#forgejo-url'), 'https://git.example.com ');
  await userEvent.click(el('#save-connections-button'));
  await expect.poll(() => puts).toHaveLength(1);

  await userEvent.fill(el('#forgejo-url'), 'https://git.example.org');
  release();
  await expect
    .poll(() => el('#connections-status').textContent)
    .toContain('Saved');

  expect(field('#forgejo-url').value).toBe('https://git.example.org');
  await inCard('Forgejo').getByLabelText('Client ID').fill('client-123');
  await button('Connect Forgejo').click();
  await expect.element(discards('Connections')).toBeVisible();
});

// The same Save's answer is what the form follows.
test('a value the server removed during a Save leaves the form', async () => {
  stored.forgejoUrl = 'https://git.example.com';
  answerPut = () => json({ ...stored, forgejoUrl: '' });
  await open();
  await ready();
  await expect
    .poll(() => field('#forgejo-url').value)
    .toBe('https://git.example.com');
  await userEvent.fill(el('#forgejo-url'), 'https://git.example.org');
  await userEvent.click(el('#save-connections-button'));
  await expect
    .poll(() => el('#connections-status').textContent?.trim())
    .toBe('Saved.');

  await expect.poll(() => field('#forgejo-url').value).toBe('');
});

// The sign-in fields are lost by leaving, however the page is left. Only the
// whole page holds both cards.
test('an install asks before it drops what is typed for Forgejo, 390px', async () => {
  await page.viewport(390, 900);
  // A fragment, so a click that is not held back stays on the test page.
  setup = {
    ...notInstalled,
    github: { ...notInstalled.github, installUrl: '#install' },
  };
  Object.assign(stored, githubLinked);
  await open();
  await ready();
  await inCard('Forgejo')
    .getByRole('textbox', { name: 'Client ID' })
    .fill('client-123');

  await link('Install the app on GitHub').click();

  await expect
    .element(
      inCard('GitHub').getByText(
        'discards what you typed in the Forgejo sign-in fields.',
        { exact: false },
      ),
    )
    .toBeVisible();
  expect(await violations()).toEqual([]);
  expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(390);
  expect(window.location.hash).toBe('#connections');
});

// The cards' spacing comes from the Settings page's own CSS, and keeping or
// moving focus across a retry from how the page loads the setup details.
for (const width of [390, 1280]) {
  test(`the sign-in controls keep apart and a retry keeps focus, ${width}px`, async () => {
    await page.viewport(width, 900);
    stored.githubOAuthConfigured = true;
    setup = notAuthorized;
    setupStatus = 500;
    await open();
    await ready();

    const gap = (above: Element, below: Element) =>
      below.getBoundingClientRect().top - above.getBoundingClientRect().bottom;
    const retry = (forge: string) =>
      button(`Try again: ${forge} setup details`);
    await expect.element(retry('GitHub')).toBeVisible();
    const github = inCard('GitHub');
    const forgejo = inCard('Forgejo');

    expect
      .soft(
        gap(
          forgejo.getByLabelText('Client ID').element(),
          forgejo.getByRole('button', { name: 'Connect Forgejo' }).element(),
        ),
        'Client ID',
      )
      .toBeGreaterThanOrEqual(12);
    expect
      .soft(
        gap(
          retry('GitHub').element(),
          github.element().querySelector('.account-line') as Element,
        ),
        'GitHub retry',
      )
      .toBeGreaterThanOrEqual(12);
    expect
      .soft(
        gap(
          retry('Forgejo').element(),
          forgejo.getByText('Instance address', { exact: true }).element(),
        ),
        'Forgejo retry',
      )
      .toBeGreaterThanOrEqual(12);

    // Still failing: the button stays, and so does focus.
    (retry('GitHub').element() as HTMLElement).focus();
    const reads = setupReads;
    const settled = settingsReads;
    await userEvent.keyboard('{Enter}');
    // The settings are read again once the setup read has been applied.
    await expect.poll(() => setupReads).toBeGreaterThan(reads);
    await expect.poll(() => settingsReads).toBeGreaterThan(settled);
    await expect.element(retry('GitHub')).toHaveFocus();

    setupStatus = 200;
    await userEvent.keyboard('{Enter}');
    await expect.element(retry('GitHub')).not.toBeInTheDocument();
    await expect
      .poll(() => document.activeElement)
      .toBe(card('GitHub').querySelector('.installations'));
  });
}

// The settings read that follows a setup read changes nothing the Save refused,
// so what the server said about a field stays beside it.
test('a refused field keeps its error through Check again', async () => {
  setup = {
    ...notInstalled,
    github: {
      ...notInstalled.github,
      installations: [],
      installationsUnavailable: true,
    },
  };
  Object.assign(stored, githubLinked);
  answerPut = () =>
    json({ error: 'forgejoUrl is refused', field: 'forgejoUrl' }, 400);
  await open();
  await ready();
  // The read that follows the setup read has landed before the Save.
  await expect.poll(() => settingsReads).toBeGreaterThanOrEqual(2);
  await userEvent.fill(el('#forgejo-url'), 'https://refused.example.com');
  await userEvent.click(el('#save-connections-button'));
  const refused = () => document.querySelector('#forgejo-url-error');
  await expect.poll(() => refused()?.checkVisibility()).toBe(true);

  const before = settingsReads;
  await button('Check again').click();
  await expect.poll(() => settingsReads).toBeGreaterThan(before);
  await new Promise((r) => setTimeout(r, 100));

  expect(refused()?.checkVisibility()).toBe(true);
});
