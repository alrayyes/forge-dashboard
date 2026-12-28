import { mount } from 'svelte';
import { afterEach, expect, test, vi } from 'vitest';
import { page } from 'vitest/browser';
import { FORGE } from '../../../tests/milestone-issues-body-helper';
import { openMilestone } from './milestone-dialog.js';
import { openRelease } from './release-dialog.js';

// Each dialog is loaded and mounted by its first open. A load that fails has to
// be tried again by the next one, not remembered until the page is reloaded.

vi.mock('svelte', async (original) => {
  const real = await original<typeof import('svelte')>();
  return { ...real, mount: vi.fn(real.mount) };
});

const realFetch = window.fetch;
afterEach(() => {
  window.fetch = realFetch;
  document.body.replaceChildren();
});

const failNextLoad = () => {
  window.fetch = (() => new Promise(() => {})) as unknown as typeof fetch;
  vi.mocked(mount).mockImplementationOnce(() => {
    throw new Error('load failed');
  });
};

test.each([
  [
    'milestone',
    () =>
      openMilestone({
        title: 'v2.0',
        targets: [{ forge: FORGE, repo: 'o/api', number: 1 }],
        opener: document.body,
        onOpenIssue: () => {},
        onOpenLinked: () => {},
      }),
  ],
  [
    'release',
    () =>
      openRelease({
        forge: FORGE,
        repo: 'o/api',
        tag: 'v2.0',
        url: 'https://example.com/o/api/releases/tag/v2.0',
        openerId: 'opener',
      }),
  ],
])('the %s dialog opens on the try after a failed load', async (_, open) => {
  failNextLoad();
  await expect(open()).rejects.toThrow('load failed');

  await open();

  await expect.element(page.getByRole('dialog')).toBeVisible();
});
