import axe from 'axe-core';
import { createRawSnippet } from 'svelte';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import '../style.css';
import { ReleasesBoard } from '#lib/features/releases/index.js';
import {
  registerForgeCapabilities,
  resetForgeCapabilities,
} from './data/forges';
import { body, json, LIST, WAITING } from './data/releases-fixture';
import { AXE_TAGS, dialogAxe } from './dialogs/dialog-axe';
import { relativeTime } from './features/rows/index.js';
import { releasesState } from './releases-state.svelte';
import { defaultFilters } from './releases-view';

// The Releases page at phone, tablet and desktop widths, light and dark, with
// and without the release dialog open (#8065).

const realFetch = window.fetch;

const details = {
  tag: 'v2.1.0',
  name: 'v2.1.0',
  url: 'https://github.com/demo-org/gadget-api/releases/tag/v2.1.0',
  publishedAt: new Date().toISOString(),
  prerelease: false,
  author: {
    login: 'demo-a',
    avatarUrl: 'https://avatars.githubusercontent.com/u/1',
    url: 'https://github.com/demo-a',
  },
  notes: {
    text: '## Features\n\n- Adds the gadget.\n- Thanks @demo-b.\n\n---\n\nReleased on GitLab as [demo/gadget 2.1.0] on 2026-01-02 by @demo-c.',
    format: 'markdown',
    truncated: false,
    edited: false,
    reactions: {
      thumbsUp: { count: 0, logins: [] },
      thumbsDown: { count: 0, logins: [] },
    },
  },
};

const snippet = (html: string) =>
  createRawSnippet(() => ({ render: () => html }));

// The list the server answers with; a test can change it.
let answer = () => json(body());

async function show(width: number, scheme: string, tab: string) {
  history.replaceState(history.state, '', `#${tab}`);
  document.documentElement.dataset.theme = scheme;
  await page.viewport(width, 900);
  await render(ReleasesBoard, {
    paused: false,
    waiting: snippet('<div id="pr-rows"></div>'),
    actions: snippet('<span>Live</span>'),
    waitingPending: false,
    ago: relativeTime,
    onfilters: () => {},
  });
}

async function open(width: number, scheme: string) {
  await show(width, scheme, 'published');
  await expect
    .poll(() => document.querySelectorAll('.release-row').length)
    .toBe(LIST.length);
}

// What a tab's states must pass at every width.
async function expectSound() {
  expect(sideways()).toBeLessThanOrEqual(0);
  const small = [
    ...document.querySelectorAll<HTMLElement>(
      '[role="tab"], .board button, .board select, .board input, .see-published a',
    ),
  ]
    .filter((el) => el.checkVisibility())
    .filter((el) => {
      const box = el.getBoundingClientRect();
      return box.width < 24 || box.height < 24;
    })
    .map((el) => el.outerHTML.slice(0, 80));
  expect(small).toEqual([]);
  const { violations } = await axe.run(document.body, { runOnly: AXE_TAGS });
  expect(violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
}

const sideways = () =>
  document.documentElement.scrollWidth - document.documentElement.clientWidth;

beforeEach(() => {
  registerForgeCapabilities([
    { forge: 'github', capabilities: { label: 'GitHub', brandMark: 'github' } },
    {
      forge: 'forgejo',
      capabilities: { label: 'Forgejo', brandMark: 'forgejo' },
    },
  ] as never);
  window.fetch = (async (url: string) => {
    const path = String(url);
    if (path.startsWith('/api/v1/releases?')) return answer();
    if (path.startsWith('/api/v1/releases/details')) return json(details);
    return new Promise<Response>(() => {});
  }) as unknown as typeof fetch;
  answer = () => json(body());
  releasesState.filters = defaultFilters();
  releasesState.waiting = WAITING;
});
afterEach(() => {
  resetForgeCapabilities();
  delete document.documentElement.dataset.theme;
  window.fetch = realFetch;
  history.replaceState(history.state, '', location.pathname);
  // The release dialog is mounted once and stays on the page: only close it.
  for (const open of document.querySelectorAll('dialog[open]'))
    (open as HTMLDialogElement).close();
});

test('the dialog names the author, links mentions and drops the GitLab line', async () => {
  await open(768, 'light');
  document.querySelector<HTMLButtonElement>('button.release-tag')?.click();
  const dialog = () =>
    document.querySelector<HTMLDialogElement>('dialog.details-dialog[open]');
  await expect
    .poll(() => dialog()?.textContent, { timeout: 10_000 })
    .toContain('Adds the gadget.');

  const byline = dialog()?.querySelector('.details-author');
  expect(byline?.textContent).toContain('Published by');
  expect(byline?.querySelector('a')?.getAttribute('href')).toBe(
    'https://github.com/demo-a',
  );
  expect(
    dialog()?.querySelector('a[href="https://github.com/demo-b"]')?.textContent,
  ).toContain('@demo-b');
  expect(dialog()?.textContent).not.toContain('Released on GitLab');
  expect(dialog()?.querySelector('hr')).toBeNull();
});

const CASES = ['light', 'dark'].flatMap((scheme) =>
  [320, 390, 768, 1280].map((width) => ({ scheme, width })),
);

test.for(CASES)(
  '$scheme, $width px: Published has no sideways scroll, big targets, clean axe',
  async ({ scheme, width }) => {
    await open(width, scheme);

    await expectSound();
  },
);

const EMPTY = 'No release pull requests are open.';
const STATES = [
  { state: 'Waiting', tab: 'waiting', expected: 'See published releases' },
  { state: 'Waiting, filtered to nothing', tab: 'waiting', search: 'zzz' },
  { state: 'Published, empty', tab: 'published', expected: 'No releases yet.' },
  {
    state: 'Published, failed',
    tab: 'published',
    expected: 'Could not load the releases',
  },
];

test.for(CASES.flatMap((at) => STATES.map((shown) => ({ ...at, ...shown }))))(
  '$scheme, $width px: $state is sound',
  async ({ scheme, width, state, tab, search, expected }) => {
    if (state === 'Waiting') releasesState.waiting = [];
    if (state === 'Published, empty')
      answer = () => json(body([], { total: 0, all: 0 }));
    if (state === 'Published, failed')
      answer = () =>
        new Response('{"error":"the store is busy"}', { status: 500 });
    await show(width, scheme, tab);
    if (search) await page.getByRole('searchbox').fill(search);

    await expect
      .poll(() => document.body.textContent)
      .toContain(expected ?? 'No release matches these filters.');
    expect(document.body.textContent).not.toContain(
      state === 'Waiting' ? 'Loading published' : EMPTY,
    );
    await expectSound();
  },
);

test.for(CASES)(
  '$scheme, $width px: axe clean with the release dialog open',
  async ({ scheme, width }) => {
    await open(width, scheme);
    document.querySelector<HTMLButtonElement>('button.release-tag')?.click();
    const dialog = () =>
      document.querySelector<HTMLDialogElement>('dialog.details-dialog[open]');
    await expect
      .poll(() => dialog()?.textContent, { timeout: 10_000 })
      .toContain('Adds the gadget.');

    const check = dialogAxe(() => dialog() as HTMLDialogElement);
    expect(await check.clean()).toEqual([]);
    expect(await check.contrastClean()).toEqual([]);
  },
);
