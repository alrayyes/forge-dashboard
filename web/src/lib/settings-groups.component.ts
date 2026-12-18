import axe from 'axe-core';
import { afterEach, expect, test } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import Settings from '../routes/(app)/settings/+page.svelte';
import {
  resetDashboardRead,
  settleDashboardRead,
} from './dashboard-read.svelte.js';
import FIXTURE from './settings-page.fixture.json';

// Settings is five groups, one shown at a time, the choice in the URL hash
// (#1680). Moved from tests/settings-groups.spec.ts (#5931). The hash to group
// mapping is pinned in settings-groups.test.ts.

const GROUPS = [
  {
    id: 'display',
    label: 'Display',
    cards: ['Appearance'],
    absent: ['GitHub', 'Webhooks'],
  },
  {
    id: 'connections',
    label: 'Connections',
    cards: ['GitHub', 'Forgejo'],
    absent: ['Issues', 'Appearance'],
  },
  {
    id: 'behaviour',
    label: 'Behaviour',
    cards: ['Pull request behavior', 'Issues', 'Forgejo auto-merge'],
    absent: ['GitHub', 'Webhooks'],
  },
  {
    id: 'integrations',
    label: 'Integrations and security',
    cards: ['Passkeys', 'API tokens'],
    absent: ['Issues', 'Appearance'],
  },
  {
    id: 'repositories',
    label: 'Repositories',
    cards: ['Repositories'],
    absent: ['Issues', 'Appearance', 'Passkeys'],
  },
] as const;

const realFetch = window.fetch;
const json = (body: unknown, status = 200) =>
  Promise.resolve(
    new Response(JSON.stringify(body), {
      status,
      headers: { 'Content-Type': 'application/json' },
    }),
  );
const answers = FIXTURE.answers as Record<string, unknown>;
let unstubbed: string[] = [];

function stub(input: RequestInfo | URL, init?: RequestInit) {
  const path = new URL(String(input), window.location.origin).pathname;
  const method = init?.method ?? 'GET';
  if (path === '/api/v1/tokens') return json([]);
  if (method === 'GET' && path in answers) return json(answers[path]);
  unstubbed.push(`${method} ${path}`);
  return json({ error: 'not stubbed' }, 404);
}

// The forges the dashboard would list when both are set up: the Forgejo
// auto-merge card is drawn from what a read lists.
async function open(hash = '', width = 1280) {
  await page.viewport(width, 900);
  window.fetch = stub as typeof fetch;
  history.replaceState(history.state, '', hash || window.location.pathname);
  settleDashboardRead({
    generatedAt: new Date().toISOString(),
    forges: [
      {
        forge: 'github',
        reachable: true,
        repoCount: 1,
        capabilities: { label: 'GitHub' },
      },
      {
        forge: 'forgejo',
        reachable: true,
        repoCount: 1,
        capabilities: { label: 'Forgejo', autoMergeManager: 'app' },
      },
    ],
    pullRequests: [],
    issues: [],
    repos: [],
    firstRefreshDone: true,
  } as never);
  const screen = await render(Settings);
  // The saved Forgejo address arriving says the settings read was applied.
  await expect
    .poll(() => el<HTMLInputElement>('#forgejo-url').value)
    .toBe('https://forge.example.test');
  return screen;
}

afterEach(() => {
  expect(unstubbed, 'requests with no stubbed answer').toEqual([]);
  unstubbed = [];
  window.fetch = realFetch;
  resetDashboardRead();
  history.replaceState(history.state, '', window.location.pathname);
});

const el = <T extends HTMLElement>(selector: string) => {
  const found = document.querySelector<T>(selector);
  if (!found) throw new Error(`nothing matches ${selector}`);
  return found;
};
const shown = (e: Element) => (e as HTMLElement).offsetParent !== null;
const headings = () =>
  [...document.querySelectorAll('h2')]
    .filter(shown)
    .map((h) => h.textContent?.trim());
const cardHeading = (name: string) =>
  page.getByRole('heading', { level: 2, name, exact: true });
const groupLink = (label: string) =>
  [
    ...document.querySelectorAll<HTMLAnchorElement>(
      'nav[aria-label="Settings groups"] a',
    ),
  ].find((a) =>
    new RegExp(`^${label}( |$)`).test(a.textContent?.trim() ?? ''),
  ) as HTMLAnchorElement;
const current = () => [
  ...document.querySelectorAll('.settings-nav [aria-current="page"]'),
];

test('opens on Display with no hash, and an unknown hash does the same', async () => {
  for (const hash of ['', '#nonsense']) {
    const screen = await open(hash);
    expect(headings()).toContain('Appearance');
    expect(document.title).toMatch(/^Settings/);
    expect(groupLink('Display').getAttribute('aria-current')).toBe('page');
    expect(headings()).not.toContain('GitHub');
    expect(el('.settings-header h1').textContent?.trim()).toBe('Settings');
    await screen.unmount();
  }
});

test('each group shows its own cards and none of the others', async () => {
  await open();
  for (const g of GROUPS) {
    await userEvent.click(groupLink(g.label));
    await expect.poll(() => window.location.hash).toBe(`#${g.id}`);
    for (const name of g.cards)
      await expect.poll(() => cardHeading(name).query()).not.toBeNull();
    for (const name of g.absent) expect(cardHeading(name).query()).toBeNull();
    expect(groupLink(g.label).getAttribute('aria-current')).toBe('page');
    expect(current()).toHaveLength(1);
  }
});

test('there is no Sharing group, and an old #sharing link opens Display', async () => {
  await open('#sharing');
  expect(groupLink('Display').getAttribute('aria-current')).toBe('page');
  expect(
    [...document.querySelectorAll('a')].filter((a) =>
      /sharing/i.test(a.textContent ?? ''),
    ),
  ).toHaveLength(0);
  expect(headings()).not.toContain('Shared with you');
});

test('hashchange, back and forward move between groups', async () => {
  await open();
  await userEvent.click(groupLink('Connections'));
  await expect.poll(headings).toContain('GitHub');
  await userEvent.click(groupLink('Behaviour'));
  await expect.poll(headings).toContain('Issues');

  history.back();
  await expect.poll(headings).toContain('GitHub');
  expect(headings()).not.toContain('Issues');
  history.forward();
  await expect.poll(headings).toContain('Issues');

  window.location.hash = '#api-tokens';
  await expect.poll(headings).toContain('API tokens');
});

test('Behaviour says what the closes and refs pills mean, and passes axe', async () => {
  await open('#behaviour');
  const note = el('#pill-style-hint');
  expect(shown(note)).toBe(true);
  expect(note.textContent?.replace(/\s+/g, ' ').trim()).toBe(
    "Pull request pills on an issue say how it is linked. A pill that starts with closes means the pull request closes the issue when it merges. One that starts with refs only references the issue and does not close it. The pop-up's Related band says which in the row's label.",
  );
  expect(note.textContent).not.toContain('line of its own');
  const result = await axe.run(document.body, {
    runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'],
  });
  expect(result.violations.map((v) => v.id)).toEqual([]);
  expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(
    window.innerWidth,
  );
});

test('the GitHub token help names the Dependabot alerts permission as optional', async () => {
  await open('#connections');
  const toggle = el('button[aria-controls="github-token-hint"]');
  await userEvent.click(toggle);
  const hint = el('#github-token-hint');
  expect(hint.textContent).toContain('Dependabot alerts — Read-only');
  expect(hint.textContent).toContain('security_events');
  expect(hint.textContent).toContain('Without it');
});

test('a token help disclosure is closed by default and toggles aria-expanded', async () => {
  await open('#connections');
  const toggles = [
    ...document.querySelectorAll<HTMLElement>('button[aria-controls]'),
  ].filter((b) => b.textContent?.includes('What does this token need?'));
  expect(toggles).toHaveLength(2);
  for (const t of toggles) {
    const panel = document.getElementById(
      t.getAttribute('aria-controls') as string,
    ) as HTMLElement;
    expect(t.getAttribute('aria-expanded')).toBe('false');
    expect(shown(panel)).toBe(false);
    await userEvent.click(t);
    await expect.poll(() => t.getAttribute('aria-expanded')).toBe('true');
    expect(shown(panel)).toBe(true);
    await userEvent.click(t);
    await expect.poll(() => t.getAttribute('aria-expanded')).toBe('false');
    expect(shown(panel)).toBe(false);
  }
});

test('unsaved edits survive switching groups', async () => {
  await open('#connections');
  await userEvent.fill(el('#github-username'), 'typed-but-unsaved');
  await userEvent.click(groupLink('Display'));
  await expect.poll(() => shown(el('#github-username'))).toBe(false);
  await userEvent.click(groupLink('Connections'));
  await expect
    .poll(() => el<HTMLInputElement>('#github-username').value)
    .toBe('typed-but-unsaved');
});

test('360px: all five groups are reachable, 44px high, with no sideways scroll', async () => {
  await open('', 360);
  for (const g of GROUPS) {
    const box = groupLink(g.label).getBoundingClientRect();
    expect(box.height, `${g.label} height`).toBeGreaterThanOrEqual(44);
    expect(box.width, `${g.label} width`).toBeGreaterThanOrEqual(44);
    expect(box.left).toBeGreaterThanOrEqual(0);
    expect(box.right).toBeLessThanOrEqual(window.innerWidth);
  }
  await userEvent.click(groupLink('Integrations and security'));
  await expect.poll(headings).toContain('Passkeys');
  expect(
    document.documentElement.scrollWidth - document.documentElement.clientWidth,
  ).toBeLessThanOrEqual(0);
});
