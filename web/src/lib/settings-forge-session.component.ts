import axe from 'axe-core';
import { afterEach, expect, test } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import Settings from '../routes/(app)/settings/+page.svelte';
import {
  resetDashboardRead,
  settleDashboardRead,
} from './dashboard-read.svelte.js';
import type { components } from './data/api-schema.js';
import { session as sessionState } from './session-state.svelte.js';
import FIXTURE from './settings-page.fixture.json';

// A session opened through a forge may not add a passkey or disconnect a
// forge (#6800). The page shows those controls locked, with the reason. The
// app layout reads the session once and writes its kind; the test does the same.

type Session = components['schemas']['SessionUser'];
const realFetch = window.fetch;
const LOCKED = 'sign in with a passkey to do this';

const json = (body: unknown, status = 200) =>
  Promise.resolve(
    new Response(JSON.stringify(body), {
      status,
      headers: { 'Content-Type': 'application/json' },
    }),
  );

async function open(
  kind: Session['kind'],
  width: number,
  saved = false,
  hash = '#integrations',
  passkeys?: unknown[],
) {
  const answers = new Map<string, unknown>(Object.entries(FIXTURE.answers));
  if (passkeys) answers.set('/api/v1/auth/credentials', passkeys);
  sessionState.kind = kind;
  if (saved)
    answers.set('/api/v1/settings', {
      ...FIXTURE.answers['/api/v1/settings'],
      // Something is saved for GitHub, so Disconnect shows.
      githubOAuthConnected: true,
    });
  window.fetch = ((input: RequestInfo | URL) => {
    const path = new URL(String(input), window.location.origin).pathname;
    if (path === '/api/v1/tokens') return json([]);
    return answers.has(path)
      ? json(answers.get(path))
      : json({ error: 'not stubbed' }, 404);
  }) as typeof fetch;
  await page.viewport(width, 900);
  history.replaceState(history.state, '', hash);
  settleDashboardRead({
    generatedAt: new Date().toISOString(),
    forges: [],
    pullRequests: [],
    issues: [],
    repos: [],
    firstRefreshDone: true,
  } as never);
  await render(Settings);
  if (passkeys?.length === 0) return;
  await expect
    .poll(() => document.getElementById('passkey-list')?.textContent)
    .toContain('Initial passkey');
}

afterEach(() => {
  sessionState.kind = null;
  sessionState.signedInWith = '';
  sessionState.hasPasskey = null;
  window.fetch = realFetch;
  resetDashboardRead();
  history.replaceState(history.state, '', window.location.pathname);
});

for (const width of [390, 768, 1280]) {
  test(`a forge session sees Add passkey locked with a reason at ${width}px`, async () => {
    await open('forge', width);
    const add = document.querySelector(
      '#passkey-form button[type="submit"]',
    ) as HTMLButtonElement;
    await expect.poll(() => add.getAttribute('aria-disabled')).toBe('true');
    expect(add.disabled).toBe(false);
    const reason = document.getElementById(
      add.getAttribute('aria-describedby') ?? 'none',
    );
    expect(reason?.textContent).toContain(LOCKED);
    const { violations } = await axe.run(document.body, {
      rules: { region: { enabled: false } },
    });
    expect(violations.map((v) => v.id)).toEqual([]);
  });

  test(`a forge session with no passkey may add one at ${width}px`, async () => {
    await open('forge', width, false, '#integrations', []);
    const add = document.querySelector(
      '#passkey-form button[type="submit"]',
    ) as HTMLButtonElement;
    await expect.poll(() => add.getAttribute('aria-disabled')).toBeNull();
    expect(add.getAttribute('aria-describedby')).toBeNull();
    expect(document.getElementById('passkey-add-locked')).toBeNull();
    const { violations } = await axe.run(document.body, {
      rules: { region: { enabled: false } },
    });
    expect(violations.map((v) => v.id)).toEqual([]);
  });

  test(`a passkey session sees Add passkey as before at ${width}px`, async () => {
    await open('passkey', width);
    const add = document.querySelector(
      '#passkey-form button[type="submit"]',
    ) as HTMLButtonElement;
    expect(add.getAttribute('aria-disabled')).toBeNull();
    expect(document.body.textContent).not.toContain(LOCKED);
    const { violations } = await axe.run(document.body, {
      rules: { region: { enabled: false } },
    });
    expect(violations.map((v) => v.id)).toEqual([]);
  });
}

const removeButton = () =>
  document.querySelector('[data-passkey-id]') as HTMLButtonElement;

for (const width of [390, 768, 1280]) {
  test(`a forge session can't remove the last passkey at ${width}px`, async () => {
    sessionState.signedInWith = 'GitHub';
    await open('forge', width);
    const button = removeButton();
    expect(button.disabled).toBe(false);
    expect(button.getAttribute('aria-disabled')).toBe('true');
    button.focus();
    expect(document.activeElement).toBe(button);
    button.click();
    expect(document.getElementById('passkey-status')?.textContent?.trim()).toBe(
      '',
    );
    const reason = document.getElementById(
      button.getAttribute('aria-describedby') ?? 'none',
    );
    expect(reason?.textContent?.trim()).toBe(
      'You signed in with GitHub. To remove your last passkey, sign in with it first.',
    );
    const { violations } = await axe.run(document.body, {
      rules: { region: { enabled: false } },
    });
    expect(violations.map((v) => v.id)).toEqual([]);
  });
}

test('a passkey session may ask to remove the only passkey', async () => {
  await open('passkey', 1280);
  expect(removeButton().disabled).toBe(false);
  expect(removeButton().getAttribute('aria-disabled')).toBeNull();
  expect(removeButton().getAttribute('aria-describedby')).toBeNull();
});

test('a forge session may disconnect while there is no passkey', async () => {
  await open('forge', 1280, true, '#connections', []);
  const button = () =>
    document.querySelector(
      'button[aria-label^="Disconnect from "]',
    ) as HTMLButtonElement;
  await expect.poll(() => button()).not.toBeNull();
  await expect.poll(() => button().getAttribute('aria-disabled')).toBeNull();
  expect(document.body.textContent).not.toContain(LOCKED);
  button().click();
  await expect
    .poll(() => document.body.textContent)
    .toContain('Confirm disconnect');
});

for (const width of [390, 768, 1280]) {
  test(`a forge session sees Disconnect locked with a reason at ${width}px`, async () => {
    // Disconnect lives in the Connections group, so open that one.
    await open('forge', width, true, '#connections');
    const button = () =>
      document.querySelector(
        'button[aria-label^="Disconnect from "]',
      ) as HTMLButtonElement;
    await expect
      .poll(() => button()?.getAttribute('aria-disabled'))
      .toBe('true');
    expect(button().disabled).toBe(false);
    // The group is drawn, not hidden.
    expect(button().getBoundingClientRect().height).toBeGreaterThan(0);
    if (width === 390)
      expect(button().getBoundingClientRect().height).toBeGreaterThanOrEqual(
        44,
      );
    button().focus();
    expect(document.activeElement).toBe(button());
    button().click();
    expect(document.body.textContent).not.toContain('Confirm disconnect');
    const reason = document.getElementById(
      button().getAttribute('aria-describedby') ?? 'none',
    );
    expect(reason?.textContent).toContain(LOCKED);
    const { violations } = await axe.run(document.body, {
      rules: { region: { enabled: false } },
    });
    expect(violations.map((v) => v.id)).toEqual([]);
  });
}
