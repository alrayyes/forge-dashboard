import { expect, test } from 'vitest';
import { render } from 'vitest-browser-svelte';
import {
  type LinkedPullRequest,
  linkedRow,
} from '#lib/linked-pull-requests.js';
import { ciPillModel } from '#lib/ui/ci-pill-model.js';
import ItemPills from './ui/ItemPills.svelte';
import type { PillRow } from './ui/pill-model.js';

// The glyph in an issue row's Closed by pill is an outline in the state's ink,
// never the browser's default black fill (#7672, as #7371 in the nav).

const REPO = 'alrayyes/app';
const none = { passed: 0, running: 0, waiting: 0, failed: 0 };
const states = {
  passed: ciPillModel({
    cls: 'success',
    glyph: 'success',
    word: 'Passed',
    counts: none,
  }),
  failed: ciPillModel({
    cls: 'failure',
    glyph: 'failure',
    word: 'Failed',
    counts: none,
  }),
  running: ciPillModel({
    cls: 'pending',
    glyph: 'running',
    word: 'Running',
    counts: none,
  }),
  queued: ciPillModel({
    cls: 'pending queued',
    glyph: 'queued',
    word: 'Queued',
    counts: none,
  }),
  cancelled: ciPillModel({
    cls: 'cancelled',
    glyph: 'cancelled',
    word: 'Cancelled',
    counts: none,
  }),
  held: ciPillModel({
    cls: 'pending',
    glyph: 'awaiting_approval',
    word: 'Waiting for workflow approval',
    awaiting: true,
  }),
  unknown: ciPillModel({
    cls: 'none',
    glyph: 'unknown',
    word: 'Unknown',
    counts: none,
  }),
};

for (const [name, model] of Object.entries(states))
  for (const theme of ['light', 'dark'])
    test(`a ${name} glyph on an issue row is an outline, ${theme}`, async () => {
      document.documentElement.dataset.theme = theme;
      const pr: LinkedPullRequest = {
        forge: 'any' as LinkedPullRequest['forge'],
        repo: REPO,
        number: 12,
        draft: false,
        pageUrl: '/pull-requests.html',
        ci: 'none',
        checks: none,
        awaitingWorkflowApproval: false,
      };
      const { container } = await render(ItemPills, {
        rows: [
          linkedRow(
            'row',
            REPO,
            [pr],
            () => ({ badge: { model }, label: model.word, said: model.word }),
            'closes',
          ) as unknown as PillRow<unknown>,
        ],
        onopen: () => {},
      });
      const glyphs = container.querySelectorAll('.ci-glyph svg');
      expect(glyphs.length).toBeGreaterThan(0);
      for (const svg of glyphs) {
        const style = getComputedStyle(svg);
        expect(style.fill).toBe('none');
        expect(style.stroke).not.toBe('none');
        expect(style.stroke).not.toBe('rgb(0, 0, 0)');
      }
      // Running draws an arc and a clock; only one shows (the other is for
      // reduced motion), so never two shapes.
      const shown = [...glyphs].filter(
        (svg) => getComputedStyle(svg).display !== 'none',
      );
      expect(shown).toHaveLength(1);
      delete document.documentElement.dataset.theme;
    });

// A bare glyph, in a container with no rule of its own, is still an outline.
test('a glyph outside every styled container is an outline', async () => {
  const host = document.createElement('div');
  host.className = 'no-such-container';
  document.body.append(host);
  const { default: CheckGlyphs } = await import('./ui/CheckGlyphs.svelte');
  const { mount, unmount } = await import('svelte');
  const app = mount(CheckGlyphs, { target: host, props: { state: 'queued' } });
  const style = getComputedStyle(host.querySelector('svg') as SVGElement);
  expect(style.fill).toBe('none');
  expect(style.stroke).not.toBe('none');
  await unmount(app);
  host.remove();
});
