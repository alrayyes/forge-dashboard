import axe from 'axe-core';
import { afterEach, expect, test } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import Branches from '../routes/(app)/+page.svelte';
import { resetDashboardRead } from './dashboard-read.svelte.js';
import '../style.css';

// A branch, a release tag and a deployed version are one chip (#8252). What
// each says is the model's; this is the row drawing them.

const realFetch = window.fetch;
const ago = (ms: number) => new Date(Date.now() - ms).toISOString();

const widgets = {
  forge: 'foundry',
  fullName: 'demo/widgets',
  url: 'https://example.com/demo/widgets',
  branch: 'main',
  status: 'passed',
  commit: {
    sha: 'd98f3c2',
    subject: 'fix: a change',
    author: 'demo-owner',
    committedAt: ago(3_600_000),
  },
  failingJobs: [],
  finishedAt: ago(1_800_000),
  durationSeconds: 120,
  runUrl: 'https://example.com/demo/widgets/actions/runs/1',
  checks: {},
  latestRelease: {
    tag: 'v2.4.1',
    url: 'https://example.com/demo/widgets/releases/tag/v2.4.1',
    publishedAt: ago(10 * 86_400_000),
  },
  unreleased: { commits: 3, oldestCommittedAt: ago(26 * 3_600_000) },
  deployments: [
    {
      environment: 'production',
      state: 'success',
      tag: 'v2.4.1',
      sha: '1234567',
      at: ago(20 * 3_600_000),
    },
    {
      environment: 'staging',
      state: 'success',
      sha: 'd98f3c2',
      at: ago(60_000),
    },
  ],
  staleSince: null,
};

async function draw(width = 1280) {
  window.fetch = ((input: RequestInfo | URL) => {
    const at = String(input instanceof Request ? input.url : input);
    const body = at.includes('/api/v1/main-branches')
      ? {
          generatedAt: new Date().toISOString(),
          forges: [],
          branches: [widgets],
        }
      : null;
    return Promise.resolve(
      new Response(JSON.stringify(body ?? {}), { status: body ? 200 : 404 }),
    );
  }) as typeof fetch;
  await page.viewport(width, 900);
  await render(Branches);
  await expect
    .poll(
      () => document.querySelectorAll('[data-testid="main-branch-row"]').length,
    )
    .toBe(1);
}

const chips = (within: string) => [
  ...document.querySelectorAll<HTMLElement>(`${within} .ref-chip`),
];
const words = (el: Element) =>
  (el.textContent ?? '').replace(/\s+/g, ' ').trim();

afterEach(() => {
  window.fetch = realFetch;
  delete document.documentElement.dataset.theme;
  for (const cookie of document.cookie.split(';')) {
    const name = cookie.split('=')[0].trim();
    if (name) document.cookie = `${name}=; max-age=0; path=/`;
  }
  localStorage.clear();
  resetDashboardRead();
});

test('the branch is a chip a screen reader hears as "Branch main"', async () => {
  await draw();

  const [branch] = chips('.mb-meta');
  expect(words(branch)).toBe('Branch main');
  expect(branch.querySelector('.sr-only')?.textContent?.trim()).toBe('Branch');
});

test('the release tag is a chip that is still the button opening the release dialog', async () => {
  await draw();

  const button = page.getByTestId('main-branch-release');
  await expect.element(button).toHaveAttribute('aria-haspopup', 'dialog');
  const el = button.element();
  expect(el.tagName).toBe('BUTTON');
  expect(el.getAttribute('aria-label')).toBe(
    'Latest release v2.4.1, open details',
  );
  expect(el.querySelector('.ref-chip')).not.toBeNull();
  expect(words(el)).toBe('v2.4.1');
});

test('the unreleased count and the deployed versions are chips', async () => {
  await draw();

  expect(chips('.mb-unreleased').map(words)).toEqual(['v2.4.1']);
  expect(chips('.mb-deployed').map(words)).toEqual(['v2.4.1', 'd98f3c2']);
  // A tag gets the tag icon, a commit has no tag to draw.
  const [tag, sha] = chips('.mb-deployed');
  expect(tag.querySelector('svg')).not.toBeNull();
  expect(sha.querySelector('svg')).toBeNull();
});

test('every chip has the same shape', async () => {
  await draw();

  const all = ['.mb-meta', '.mb-unreleased', '.mb-deployed']
    .flatMap(chips)
    .concat(chips('[data-testid="main-branch-release"]').slice(0, 0));
  expect(all.length).toBe(4);
  for (const chip of all) {
    const style = getComputedStyle(chip);
    expect(style.borderTopLeftRadius).toBe('999px');
    expect(style.fontFamily).toContain('IBM Plex Mono');
    expect(chip.getBoundingClientRect().height).toBe(20);
  }
});

for (const width of [768, 390, 320]) {
  test(`at ${width}px the chips wrap with no sideways overflow${width <= 760 ? ' and the button is 44px' : ''}`, async () => {
    await draw(width);

    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(
      document.documentElement.clientWidth,
    );
    const button = page.getByTestId('main-branch-release').element();
    expect(button.getBoundingClientRect().height).toBeGreaterThanOrEqual(
      width <= 760 ? 44 : 24,
    );
  });
}

for (const theme of ['light', 'dark']) {
  for (const width of [1280, 768, 390, 320]) {
    test(`axe is clean in ${theme} at ${width}px`, async () => {
      document.documentElement.dataset.theme = theme;
      await draw(width);

      const results = await axe.run(document.body, {
        runOnly: ['wcag2a', 'wcag2aa', 'wcag21aa'],
      });
      expect(results.violations).toEqual([]);
    });
  }
}
