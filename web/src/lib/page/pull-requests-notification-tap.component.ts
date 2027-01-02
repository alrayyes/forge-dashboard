import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { dashboardBody } from '../../../../tests/dashboard-body-helper';
import generated from '../../../../tests/generated/forge-capabilities.json';
import { resetDashboardRead } from '../data/dashboard-read.svelte.js';
import { resetForgeCapabilities } from '../data/forges';
import { teachShippedForges } from '../data/forges-fixture';
import Dashboard from './Dashboard.svelte';

// The address a tapped approval notification opens (#8762): the pull
// request's checks dialog, over its row on Pull requests. No server behind it.

const realFetch = window.fetch;
const realAddress = window.location.href;
const REPO = 'octo-demo/widgets';
const table = generated as { forges: Record<string, object> };

const pullRequest = (draft: boolean) => ({
  forge: 'github',
  repo: REPO,
  number: 7,
  title: 'A change',
  url: `https://example.test/${REPO}/pull/7`,
  author: 'somebody',
  draft,
  ci: 'pending',
  labels: [],
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
  mergeStatus: 'blocked',
  behind: false,
  kind: 'regular',
});

const board = (pullRequests: unknown[]) =>
  dashboardBody({
    forges: [
      {
        forge: 'github',
        reachable: true,
        repoCount: 1,
        capabilities: { ...table.forges.github },
      },
    ],
    pullRequests,
  });

// What the board lists, and what asking for drafts too finds.
let listed: unknown[] = [];
let drafts: unknown[] = [];

class QuietSource {
  static CONNECTING = 0;
  static OPEN = 1;
  static CLOSED = 2;
  readyState = 1;
  onopen: (() => void) | null = null;
  onmessage: unknown = null;
  onerror: unknown = null;
  constructor() {
    queueMicrotask(() => this.onopen?.());
  }
  addEventListener() {}
  removeEventListener() {}
  close() {}
}

beforeEach(() => {
  localStorage.clear();
  resetDashboardRead();
  teachShippedForges();
  listed = [pullRequest(false)];
  drafts = [];
  vi.stubGlobal('EventSource', QuietSource);
  window.fetch = ((input: RequestInfo | URL) => {
    const url = new URL(
      String(input instanceof Request ? input.url : input),
      window.location.origin,
    );
    if (url.pathname.startsWith('/api/v1/dashboard')) {
      const all = url.searchParams.get('includeDrafts') === 'true';
      return Promise.resolve(
        Response.json(board(all ? [...listed, ...drafts] : listed)),
      );
    }
    return Promise.resolve(new Response('{}', { status: 404 }));
  }) as typeof fetch;
});

afterEach(() => {
  document.querySelector<HTMLDialogElement>('dialog[open]')?.close();
  window.fetch = realFetch;
  history.replaceState(history.state, '', realAddress);
  vi.unstubAllGlobals();
  resetDashboardRead();
  resetForgeCapabilities();
  localStorage.clear();
});

async function tap() {
  history.replaceState(history.state, '', `?open=pipeline&pr=github/${REPO}/7`);
  await render(Dashboard, { view: 'pulls' });
}

const dialog = (id: string) =>
  document.getElementById(id) as HTMLDialogElement | null;
const params = () => new URLSearchParams(window.location.search);

async function opensChecks() {
  await expect.poll(() => dialog('pipeline-dialog')?.open).toBe(true);
  expect(dialog('pipeline-dialog')?.textContent).toContain(REPO);
  expect(document.querySelectorAll('dialog[open]')).toHaveLength(1);
  // A reload shows the board, not the dialog again.
  expect(params().get('open')).toBeNull();
  expect(params().get('pr')).toBeNull();
}

test("opens the checks dialog of the pull request's row", async () => {
  await tap();
  await opensChecks();

  dialog('pipeline-dialog')?.close();
  await expect
    .poll(() => document.activeElement?.id)
    .toContain('pipeline-trigger-');
});

test('opens the checks of a pull request the board leaves out', async () => {
  drafts = [pullRequest(true)];
  listed = [];
  await tap();
  await opensChecks();
});
