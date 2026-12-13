import axe from 'axe-core';
import { afterEach, expect, test } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import Settings from '../routes/(app)/settings/+page.svelte';
import {
  resetDashboardRead,
  settleDashboardRead,
} from './dashboard-read.svelte.js';
import FIXTURE from './settings-page.fixture.json';

// An avatar on a host other than the saved Forgejo instance is refused, and
// Settings says so inside the Forgejo card instead of leaving initials
// unexplained. One amber note, hosts in monospace, no dismiss, tied to the URL
// field, absent when nothing is skipped (#3683).
// Moved from tests/settings-avatar-skipped.spec.ts (#5931).

const NOTE = '#forgejo-avatar-skipped';
const WCAG = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];
const URL_SAVED = 'https://forge.example.test';

const realFetch = window.fetch;
const unstubbed: string[] = [];

const json = (body: unknown, status = 200) =>
  Promise.resolve(
    new Response(JSON.stringify(body), {
      status,
      headers: { 'Content-Type': 'application/json' },
    }),
  );

async function open(
  skipped: string[],
  width = 1280,
  scheme: 'light' | 'dark' = 'light',
) {
  const answers = FIXTURE.answers as Record<string, unknown>;
  window.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
    const path = new URL(String(input), window.location.origin).pathname;
    const method = init?.method ?? 'GET';
    if (method === 'GET' && path === '/api/v1/tokens') return json([]);
    if (method === 'GET' && path === '/api/v1/settings')
      return json({
        ...(answers[path] as object),
        forgejoTokenSet: true,
        forgejoSkippedAvatarHosts: skipped,
      });
    if (method === 'GET' && path in answers) return json(answers[path]);
    unstubbed.push(`${method} ${path}`);
    return json({ error: 'not stubbed' }, 404);
  }) as typeof fetch;
  document.documentElement.setAttribute('data-theme', scheme);
  await page.viewport(width, 900);
  history.replaceState(history.state, '', '#connections');
  settleDashboardRead({
    generatedAt: new Date().toISOString(),
    forges: [],
    pullRequests: [],
    issues: [],
    repos: [],
    firstRefreshDone: true,
  } as never);
  await render(Settings);
  await expect.poll(() => field('#forgejo-url')?.value).toBe(URL_SAVED);
  await expect.poll(() => field('#forgejo-url')?.offsetParent).not.toBeNull();
  await document.fonts.ready;
}

afterEach(() => {
  window.fetch = realFetch;
  resetDashboardRead();
  document.documentElement.removeAttribute('data-theme');
  history.replaceState(history.state, '', window.location.pathname);
  expect(unstubbed.splice(0), 'requests with no stubbed answer').toEqual([]);
});

const field = (selector: string) =>
  document.querySelector<HTMLInputElement>(selector);
const all = (selector: string) => [
  ...document.querySelectorAll<HTMLElement>(selector),
];
const spoken = (el: Element) => el.textContent?.replace(/\s+/g, ' ').trim();
const describedBy = () =>
  field('#forgejo-url')?.getAttribute('aria-describedby') ?? '';
const violations = async () =>
  (await axe.run(document.body, { runOnly: WCAG })).violations.map(
    (v) => `${v.id}: ${v.help}`,
  );

for (const [width, scheme] of [
  [360, 'light'],
  [390, 'light'],
  [1280, 'light'],
  [360, 'dark'],
  [1280, 'dark'],
] as const) {
  test(`the note names the skipped host at ${width}px, ${scheme}`, async () => {
    await open(['gravatar.example'], width, scheme);

    await expect.poll(() => all(NOTE)).toHaveLength(1);
    const [note] = all(NOTE);
    expect(note.offsetParent).not.toBeNull();
    expect(spoken(note)).toBe(
      'Avatars from another host were skipped: gravatar.example. Initials are shown instead.',
    );
    const [code, ...rest] = all(`${NOTE} code`);
    expect(rest).toEqual([]);
    expect(spoken(code)).toBe('gravatar.example');
    expect(getComputedStyle(code).fontFamily).toMatch(/mono/i);
    expect(describedBy().split(/\s+/)).toContain('forgejo-avatar-skipped');
    // Inside the Forgejo card, with no dismiss control.
    expect(field('#forgejo-url')?.closest('.card')?.contains(note)).toBe(true);
    expect(all(`${NOTE} button`)).toEqual([]);
    // The words carry the state; the icon is decoration.
    expect(note.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
    // It wraps inside the card, not past it.
    expect(note.scrollWidth).toBeLessThanOrEqual(note.clientWidth);
    expect(await violations()).toEqual([]);
  });
}

test('several skipped hosts are listed in one note', async () => {
  await open(['a.example', 'b.example']);

  await expect.poll(() => all(NOTE)).toHaveLength(1);
  expect(spoken(all(NOTE)[0])).toBe(
    'Avatars from other hosts were skipped: a.example, b.example. Initials are shown instead.',
  );
  expect(all(`${NOTE} code`)).toHaveLength(2);
});

for (const width of [360, 390, 1280]) {
  test(`no note and no description when nothing is skipped at ${width}px`, async () => {
    await open([], width);

    expect(all(NOTE)).toEqual([]);
    expect(describedBy()).not.toContain('forgejo-avatar-skipped');
    expect(await violations()).toEqual([]);
  });
}

test('on a phone the inputs and buttons stay 44px tall', async () => {
  await open(['gravatar.example'], 390);
  await expect.poll(() => all(NOTE)).toHaveLength(1);
  // The Save button shows once a field has changed.
  await page.elementLocator(all('#forgejo-username')[0]).fill('someone');
  await expect.poll(() => all('#save-connections-button')).toHaveLength(1);

  for (const selector of [
    '#forgejo-url',
    '#forgejo-token',
    '#forgejo-username',
    'button.token-toggle[data-target="forgejo-token"]',
    '#save-connections-button',
  ]) {
    await expect
      .poll(() => all(selector)[0]?.getBoundingClientRect().height, {
        message: selector,
      })
      .toBeGreaterThanOrEqual(44);
  }
});
