import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import generated from '../../../../../tests/generated/forge-capabilities.json';
import { resetForgeCapabilities } from '../../../lib/data/forges';
import { teachShippedForges } from '../../../lib/data/forges-fixture';
import { body as releasesBody } from '../../../lib/data/releases-fixture';
import { releasePackages } from '../../../lib/release-packages.svelte.ts';
import Releases from './+page.svelte';

// A package published while the Releases page is open shows its pill without a
// refresh (#8051). The server says so with a `needsYou` notice on the
// dashboard stream, which carries nothing, so the page asks for the list again.

const table = generated as { forges: Record<string, object> };
const realFetch = window.fetch;

const published = {
  forge: 'github',
  fullName: 'demo/widgets',
  type: 'npm',
  name: 'widgets',
  version: '2.4.1',
  url: 'https://example.com/demo/widgets/packages/1',
  at: '2026-12-23T10:00:00Z',
};

const release = {
  forge: 'github',
  repo: 'demo/widgets',
  number: 1,
  title: 'chore(main): release 2.4.1',
  url: 'https://example.com/demo/widgets/pull/1',
  author: 'demo',
  draft: false,
  ci: 'success',
  mergeStatus: 'mergeable',
  labels: [],
  kind: 'release',
  createdAt: '2026-12-23T09:00:00Z',
  updatedAt: '2026-12-23T09:00:00Z',
};

const snapshot = () => ({
  generatedAt: new Date().toISOString(),
  forges: [
    {
      forge: 'github',
      reachable: true,
      repoCount: 1,
      capabilities: { ...table.forges.github },
    },
  ],
  repos: [],
  pullRequests: [release],
  issues: [],
  openIssueCount: 0,
  readIntervalSeconds: 600,
});

type Listener = (event: { data?: string }) => void;
class FakeSource {
  static CONNECTING = 0;
  static OPEN = 1;
  static CLOSED = 2;
  static all: FakeSource[] = [];
  readyState = 1;
  onopen: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onmessage: Listener | null = null;
  private listeners = new Map<string, Listener[]>();
  constructor(public url: string) {
    FakeSource.all.push(this);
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

let packages: unknown[] = [];
let releaseReads = 0;

beforeEach(() => {
  sessionStorage.clear();
  localStorage.clear();
  teachShippedForges();
  packages = [];
  releaseReads = 0;
  FakeSource.all = [];
  vi.stubGlobal('EventSource', FakeSource);
  window.fetch = ((input: RequestInfo | URL) => {
    const path = new URL(String(input), window.location.origin).pathname;
    if (path === '/api/v1/releases') releaseReads++;
    const body =
      path === '/api/v1/dashboard' || path === '/api/v1/dashboard/refresh'
        ? snapshot()
        : path === '/api/v1/packages'
          ? { packages }
          : path === '/api/v1/releases'
            ? releasesBody([])
            : {};
    return Promise.resolve(new Response(JSON.stringify(body)));
  }) as typeof fetch;
});

afterEach(() => {
  window.fetch = realFetch;
  vi.unstubAllGlobals();
  localStorage.clear();
  sessionStorage.clear();
  history.replaceState(history.state, '', location.pathname);
  releasePackages.list = [];
  resetForgeCapabilities();
});

const pills = () =>
  document.querySelectorAll('[data-testid="package-pill"]').length;

// The page has drawn its row and opened the stream, with no package yet.
async function open() {
  await page.viewport(1280, 900);
  await render(Releases);
  await expect.element(page.getByText('v2.4.1')).toBeVisible();
  await expect.poll(() => FakeSource.all.length).toBeGreaterThan(0);
  expect(pills()).toBe(0);
}

test('a package published while the page is open gets its pill on the needsYou notice', async () => {
  await open();

  packages = [published];
  for (const source of FakeSource.all) source.emit('needsYou');

  await expect.poll(pills).toBe(1);
});

test('a package published while the stream was away gets its pill when it opens again', async () => {
  await open();

  packages = [published];
  for (const source of FakeSource.all) source.emit('open');

  await expect.poll(pills).toBe(1);
});

test('Refresh now reads the published releases again, Live updates off too', async () => {
  await open();
  await page.getByRole('tab', { name: 'Published' }).click();
  await expect.poll(() => releaseReads).toBe(1);
  await page.getByRole('switch', { name: 'Live updates' }).click();

  await page.getByRole('button', { name: 'Refresh now' }).click();

  await expect.poll(() => releaseReads).toBe(2);
});
