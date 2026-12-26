import axe from 'axe-core';
import { createRawSnippet } from 'svelte';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import '../style.css';
import { AXE_TAGS, dialogAxe } from './dialog-axe';
import { registerForgeCapabilities, resetForgeCapabilities } from './forges';
import ReleasesBoard from './ReleasesBoard.svelte';
import { body, json, LIST, WAITING } from './releases-fixture';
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

async function open(width: number, scheme: string) {
  document.documentElement.dataset.theme = scheme;
  await page.viewport(width, 900);
  await render(ReleasesBoard, {
    paused: false,
    waiting: snippet('<div id="pr-rows"></div>'),
    actions: snippet('<span>Live</span>'),
    waitingPending: false,
    onfilters: () => {},
  });
  await expect
    .poll(() => document.querySelectorAll('.release-row').length)
    .toBe(LIST.length);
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
    if (path.startsWith('/api/v1/releases?')) return json(body());
    if (path.startsWith('/api/v1/releases/details')) return json(details);
    return new Promise<Response>(() => {});
  }) as unknown as typeof fetch;
  releasesState.filters = defaultFilters();
  releasesState.waiting = WAITING;
});
afterEach(() => {
  resetForgeCapabilities();
  delete document.documentElement.dataset.theme;
  window.fetch = realFetch;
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
  '$scheme, $width px: no sideways scroll, targets big enough, axe clean',
  async ({ scheme, width }) => {
    await open(width, scheme);

    expect(sideways()).toBeLessThanOrEqual(0);
    const small = [
      ...document.querySelectorAll<HTMLElement>(
        '.board button, .board select, .board input',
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
