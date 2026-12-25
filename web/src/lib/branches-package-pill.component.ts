import axe from 'axe-core';
import { afterEach, expect, test, vi } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import Branches from '../routes/(app)/+page.svelte';
import {
  resetDashboardRead,
  settleDashboardRead,
} from './dashboard-read.svelte.js';
import '../style.css';

// The package pill beside a row's release tag (#8051). Which package belongs
// to which release is main-branch-packages.test.ts's; this is the row drawing it.

const realFetch = window.fetch;

function row(fullName: string, extra: Record<string, unknown>) {
  return {
    forge: 'foundry',
    fullName,
    url: `https://example.com/${fullName}`,
    branch: 'main',
    status: 'passed',
    commit: {
      sha: 'd98f3c2',
      subject: 'fix: a change',
      author: 'demo-owner',
      committedAt: new Date(Date.now() - 3_600_000).toISOString(),
    },
    failingJobs: [],
    finishedAt: new Date(Date.now() - 1_800_000).toISOString(),
    durationSeconds: 120,
    runUrl: `https://example.com/${fullName}/actions/runs/1`,
    checks: {},
    latestRelease: {
      tag: 'v2.4.1',
      url: `https://example.com/${fullName}/releases/tag/v2.4.1`,
      publishedAt: new Date(Date.now() - 10 * 86_400_000).toISOString(),
    },
    staleSince: null,
    ...extra,
  };
}

const packages = [
  {
    forge: 'foundry',
    fullName: 'demo/widgets',
    type: 'npm',
    name: 'widgets',
    version: '2.4.1',
    url: 'https://example.com/demo/widgets/packages/1',
    at: new Date().toISOString(),
  },
];

async function draw(
  branches: unknown[],
  width = 1280,
  published: unknown[] = packages,
) {
  window.fetch = ((input: RequestInfo | URL) => {
    const at = String(input instanceof Request ? input.url : input);
    const body = at.includes('/api/v1/main-branches')
      ? { generatedAt: new Date().toISOString(), forges: [], branches }
      : at.includes('/api/v1/packages')
        ? { packages: published }
        : null;
    return Promise.resolve(
      new Response(JSON.stringify(body ?? {}), { status: body ? 200 : 404 }),
    );
  }) as typeof fetch;
  await page.viewport(width, 900);
  await render(Branches);
  await expect.poll(() => rows().length).toBe(branches.length);
}

const rows = () => [
  ...document.querySelectorAll<HTMLElement>('[data-testid="main-branch-row"]'),
];

afterEach(() => {
  window.fetch = realFetch;
  document.documentElement.removeAttribute('data-theme');
  for (const cookie of document.cookie.split(';')) {
    const name = cookie.split('=')[0].trim();
    if (name) document.cookie = `${name}=; max-age=0; path=/`;
  }
  localStorage.clear();
  resetDashboardRead();
});

test('a row whose release has a package shows its pill, and only that row', async () => {
  await draw([row('demo/widgets', {}), row('demo/quiet', {})]);

  await expect
    .element(
      page.getByRole('link', { name: 'npm package widgets 2.4.1, open' }),
    )
    .toHaveAttribute('href', 'https://example.com/demo/widgets/packages/1');
  expect(
    document.querySelectorAll('[data-testid="package-pill"]'),
  ).toHaveLength(1);
});

test('the pill is 24px tall and reaches 44px to tap on a phone, with no axe findings', async () => {
  await draw([row('demo/widgets', {})], 390);

  const pill = page.getByTestId('package-pill');
  await expect.element(pill).toBeVisible();
  const el = pill.element() as HTMLElement;
  expect(el.getBoundingClientRect().height).toBeLessThanOrEqual(26);
  const after = getComputedStyle(el, '::after');
  expect(Math.abs(parseFloat(after.top))).toBeGreaterThanOrEqual(10);
  expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(390);
  expect((await axe.run(rows()[0])).violations).toEqual([]);
});

const ofTypes = (types: string[], extra: Record<string, unknown> = {}) =>
  types.map((type) => ({ ...packages[0], type, ...extra }));

test('three types show two pills and a +1', async () => {
  await draw(
    [row('demo/widgets', {})],
    1280,
    ofTypes(['npm', 'container', 'pypi']),
  );

  expect(
    document.querySelectorAll('[data-testid="package-pill"]'),
  ).toHaveLength(2);
  await expect.element(page.getByTestId('package-more')).toBeVisible();
  expect(
    document.querySelector('[data-testid="package-more"]')?.textContent,
  ).toContain('+1');
});

test('a package with no link is a pill that is not a link', async () => {
  await draw([row('demo/widgets', {})], 1280, ofTypes(['npm'], { url: '' }));

  await expect.element(page.getByTestId('package-pill')).toBeVisible();
  expect(document.querySelector('a[data-testid="package-pill"]')).toBeNull();
});

// #8613 reverses #8180's underline: a boxed pill's cue is the ring.
test('the link text is not underlined', async () => {
  await draw([row('demo/widgets', {})]);

  const pill = page.getByTestId('package-pill').element() as HTMLElement;
  expect(getComputedStyle(pill).textDecorationLine).toBe('none');
});

test('two types fit a phone without sideways scrolling', async () => {
  await draw([row('demo/widgets', {})], 390, ofTypes(['npm', 'container']));

  expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(390);
});

test.each(['light', 'dark'])(
  'axe is clean on a row with pills in %s',
  async (theme) => {
    document.documentElement.dataset.theme = theme;
    await draw(
      [row('demo/widgets', {})],
      1280,
      ofTypes(['npm', 'container', 'pypi']),
    );

    expect((await axe.run(rows()[0])).violations).toEqual([]);
  },
);

// The server says a package changed with a `needsYou` notice that carries
// nothing; the page asks for the list again, so a deleted version loses its pill.
type Listener = (event: { data?: string }) => void;
class FakeSource {
  static CONNECTING = 0;
  static OPEN = 1;
  static CLOSED = 2;
  static all: FakeSource[] = [];
  readyState = 1;
  onopen: (() => void) | null = null;
  onerror: (() => void) | null = null;
  private listeners = new Map<string, Listener[]>();
  constructor(public url: string) {
    FakeSource.all.push(this);
    queueMicrotask(() => this.onopen?.());
  }
  addEventListener(type: string, fn: Listener) {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), fn]);
  }
  removeEventListener() {}
  emit(type: string) {
    for (const fn of this.listeners.get(type) ?? []) fn({ data: '{}' });
  }
  close() {
    this.readyState = 2;
  }
}

test('a version the server drops loses its pill after the needsYou notice', async () => {
  vi.stubGlobal('EventSource', FakeSource);
  FakeSource.all = [];
  let published: unknown[] = packages;
  const branches = [row('demo/widgets', {})];
  window.fetch = ((input: RequestInfo | URL) => {
    const at = String(input instanceof Request ? input.url : input);
    const body = at.includes('/api/v1/main-branches')
      ? { generatedAt: new Date().toISOString(), forges: [], branches }
      : at.includes('/api/v1/packages')
        ? { packages: published }
        : null;
    return Promise.resolve(
      new Response(JSON.stringify(body ?? {}), { status: body ? 200 : 404 }),
    );
  }) as typeof fetch;
  await render(Branches);
  await expect.element(page.getByTestId('package-pill')).toBeVisible();

  published = [];
  await expect.poll(() => FakeSource.all.length).toBeGreaterThan(0);
  for (const source of FakeSource.all) source.emit('needsYou');

  await expect
    .poll(
      () => document.querySelectorAll('[data-testid="package-pill"]').length,
    )
    .toBe(0);
  vi.unstubAllGlobals();
});
