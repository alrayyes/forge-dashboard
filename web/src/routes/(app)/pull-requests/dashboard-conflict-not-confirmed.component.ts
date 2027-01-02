import axe from 'axe-core';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { cdp, page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import { resetForgeCapabilities } from '#lib/data/forges.js';
import { teachShippedForges } from '#lib/data/forges-fixture.js';
import { AXE_TAGS } from '#lib/dialogs/dialog-axe.js';
import {
  allowedActionsFor,
  statusFor,
} from '../../../../../tests/allowed-actions-stand-in';
import { dashboardBody } from '../../../../../tests/dashboard-body-helper';
import generated from '../../../../../tests/generated/forge-capabilities.json';
import PullRequests from './+page.svelte';

// A Forgejo pull request the forge refused with a conflict says Conflicting and
// names the files. One whose flag stayed false past the check window, with no
// refusal naming a conflict, says "Conflict not confirmed" and prints the reason
// beside it (#3308, #4531). GitHub rows are unchanged. The real Pull requests
// page is mounted over a stand-in answer from /api/v1/dashboard.
// Moved whole from tests/conflict-not-confirmed.spec.ts (#5931): the page only
// reads the dashboard, so the component proves the same things.

// The server's `status` and `allowedActions` come from the table a Go test
// generates from its rules, as the spec's stand-in filled them in. The hidden
// "Merge conflict" words and the refused Merge are drawn from them.
function makePR(number: number, overrides: Record<string, unknown> = {}) {
  const raw = {
    forge: 'forgejo',
    repo: 'andthensome/homepage',
    number,
    title: `Pull request ${number}`,
    url: `https://example.com/${number}`,
    author: 'ryankes',
    draft: false,
    ci: 'success',
    labels: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date(Date.now() - number * 1000).toISOString(),
    mergeStatus: 'conflicting',
    behind: true,
    kind: 'regular',
    ...overrides,
  };
  return {
    ...raw,
    status: statusFor(raw),
    allowedActions: allowedActionsFor(raw),
    outOfDate: true,
  };
}

const PRS = [
  makePR(1, {
    title: 'Refused naming files',
    conflictConfirmed: true,
    conflictFiles: ['a.txt', 'docs/b.md'],
  }),
  makePR(2, { title: 'Flag only', conflictConfirmed: false }),
  makePR(3, { title: 'GitHub conflict', forge: 'github' }),
];

const table = generated as { forges: Record<string, object> };

const forge = (id: string) => ({
  forge: id,
  reachable: true,
  repoCount: 1,
  capabilities: { ...table.forges[id] },
});

const realFetch = window.fetch;
let unstubbed: string[] = [];

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

const bodies: Record<string, () => unknown> = {
  '/api/v1/dashboard': () =>
    dashboardBody({
      generatedAt: new Date().toISOString(),
      forges: [forge('forgejo'), forge('github')],
      pullRequests: PRS,
      issues: [],
    }),
  '/api/v1/status': () => ({ phase: 'ready', version: 'dev' }),
  '/api/v1/settings/filter-state': () => ({}),
  '/api/v1/packages': () => ({ packages: [], registryReleases: [] }),
};

function clearState() {
  for (const cookie of document.cookie.split(';')) {
    const name = cookie.split('=')[0].trim();
    // biome-ignore lint/suspicious/noDocumentCookie: clearing test state
    if (name) document.cookie = `${name}=; max-age=0; path=/`;
  }
  localStorage.clear();
  sessionStorage.clear();
}

const colorScheme = (value: string) =>
  cdp().send('Emulation.setEmulatedMedia', {
    features: value ? [{ name: 'prefers-color-scheme', value }] : [],
  });

beforeEach(() => {
  clearState();
  teachShippedForges();
  // The live stream never connects: the page draws what the read answered.
  vi.stubGlobal(
    'EventSource',
    class {
      addEventListener() {}
      removeEventListener() {}
      close() {}
    },
  );
  window.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
    const path = new URL(String(input), window.location.origin).pathname;
    const body = bodies[path];
    if (body !== undefined) return Promise.resolve(json(body()));
    unstubbed.push(`${init?.method ?? 'GET'} ${path}`);
    return Promise.resolve(json({ error: 'not stubbed' }, 404));
  }) as typeof fetch;
});

afterEach(async () => {
  window.fetch = realFetch;
  vi.unstubAllGlobals();
  await colorScheme('');
  clearState();
  resetForgeCapabilities();
  expect(unstubbed, 'requests with no stubbed answer').toEqual([]);
  unstubbed = [];
});

const rows = () => [
  ...document.querySelectorAll<HTMLElement>('#pr-rows > .row'),
];

async function open(scheme: string, width: number) {
  await colorScheme(scheme);
  await page.viewport(width, 900);
  await render(PullRequests);
  await expect.poll(() => rows().length).toBe(3);
}

const row = (title: string) => {
  const found = rows().find((r) => r.textContent?.includes(title));
  if (!found) throw new Error(`no row ${title}`);
  return found;
};

// The words of every match, so a second or a missing one fails too.
const words = (title: string, selector: string) =>
  [...row(title).querySelectorAll(selector)].map((el) =>
    el.textContent?.replace(/\s+/g, ' ').trim(),
  );

const shown = (title: string, selector: string) =>
  row(title).querySelector(selector)?.checkVisibility({
    visibilityProperty: true,
    opacityProperty: true,
  });

const VIEWS = ['light', 'dark'].flatMap((scheme) =>
  [390, 820, 1280].map((width) => ({ scheme, width })),
);

test.for(VIEWS)(
  '$scheme at $width px: a refused conflict says Conflict and names where',
  async ({ scheme, width }) => {
    await open(scheme, width);
    const title = 'Refused naming files';

    // The chip says the conflict; no boxed note repeats it, and its words
    // are on the page as hidden text.
    await expect
      .poll(() => words(title, '.merge-pill.conflicting'))
      .toEqual(['Conflict']);
    expect(shown(title, '.merge-pill')).toBe(true);
    expect(words(title, '.status-area')).toEqual([]);
    expect(words(title, '.status-flags .sr-only').join(' ')).toContain(
      'Merge conflict',
    );
    expect(words(title, '.merge-where')).toEqual(['In a.txt, docs/b.md']);
    expect(shown(title, '.merge-where')).toBe(true);
  },
);

test.for(VIEWS)(
  '$scheme at $width px: a flag-only conflict says Conflict not confirmed, with its reason printed beside it',
  async ({ scheme, width }) => {
    await open(scheme, width);
    const title = 'Flag only';

    await expect
      .poll(() => words(title, '.merge-pill.unconfirmed'))
      .toEqual(['Conflict not confirmed']);
    expect(row(title).textContent).not.toContain('Conflicting');
    // Real text from the first paint: no button to press, nothing hidden.
    expect(
      page
        .elementLocator(row(title))
        .getByRole('button', { name: 'Conflict not confirmed' })
        .elements(),
    ).toHaveLength(0);
    expect(words(title, '.merge-where').join(' ')).toContain(
      'No merge or update has been refused with a conflict yet',
    );
    expect(shown(title, '.merge-where')).toBe(true);
  },
);

test.for(VIEWS)(
  '$scheme at $width px: a GitHub conflict is unchanged',
  async ({ scheme, width }) => {
    await open(scheme, width);
    const title = 'GitHub conflict';

    await expect
      .poll(() => words(title, '.merge-pill.conflicting'))
      .toEqual(['Conflict']);
    expect(words(title, '.status-area')).toEqual([]);
    expect(words(title, '.status-flags .sr-only').join(' ')).toContain(
      'Merge conflict',
    );
    expect(words(title, '.merge-where')).toEqual([]);
  },
);

test.for(VIEWS)(
  '$scheme at $width px: has no axe violations',
  async ({ scheme, width }) => {
    await open(scheme, width);

    const { violations } = await axe.run(document.body, { runOnly: AXE_TAGS });
    expect(violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
  },
);
