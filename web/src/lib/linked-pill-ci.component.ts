import axe from 'axe-core';
import { expect, test } from 'vitest';
import { cdp, page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import {
  type LinkedPullRequest,
  linkedFold,
} from '#lib/linked-pull-requests.js';
import { ciPillModel } from '#lib/ui/ci-pill-model.js';
import ItemPill from './ui/ItemPill.svelte';

// The CI state inside a linked pill in the Related band is its icon and words, never a second
// capsule (#6400). The state colours' own rules must not draw one.

const REPO = 'alrayyes/app';
const counts = { passed: 8, running: 2, waiting: 30, failed: 0 };
const states = {
  running: ciPillModel({
    cls: 'pending',
    glyph: 'running',
    word: 'Running',
    counts,
  }),
  queued: ciPillModel({
    cls: 'pending queued',
    glyph: 'queued',
    word: 'Queued',
    counts: { passed: 0, running: 0, waiting: 4, failed: 0 },
  }),
  passed: ciPillModel({
    cls: 'success',
    glyph: 'success',
    word: 'Passed',
    counts: { passed: 4, running: 0, waiting: 0, failed: 0 },
  }),
  failed: ciPillModel({
    cls: 'failure',
    glyph: 'failure',
    word: 'Failed',
    counts: { passed: 4, running: 0, waiting: 0, failed: 1 },
  }),
  held: ciPillModel({
    cls: 'pending',
    glyph: 'awaiting_approval',
    word: 'Waiting for workflow approval',
    awaiting: true,
  }),
};

const media = (name: string, value: string) =>
  cdp().send('Emulation.setEmulatedMedia', { features: [{ name, value }] });

async function draw(model: (typeof states)[keyof typeof states], repo = REPO) {
  const pr: LinkedPullRequest = {
    // Nothing here depends on which forge it is.
    forge: 'any' as LinkedPullRequest['forge'],
    repo,
    number: 12,
    draft: false,
    pageUrl: '/pull-requests.html',
    ci: 'none',
    checks: counts,
    awaitingWorkflowApproval: false,
  };
  // The Related band's pill is the one that carries the pipeline as a pill;
  // a list row draws it as a glyph.
  const [pill] =
    linkedFold('row', REPO, [pr], () => ({
      badge: { model },
      label: model.word,
      said: model.word,
    }))?.pills ?? [];
  const { container } = await render(ItemPill, { pill });
  return container;
}

// The state is the pill's right segment: a divider on its left and nothing else,
// reaching the pill's own edge above, below and to the right.
function expectSegment(container: Element) {
  const pill = container.querySelector('.linked-pr') as Element;
  const track = pill.querySelector('.ci-track') as Element;
  const style = getComputedStyle(track);
  for (const side of ['Top', 'Right', 'Bottom'] as const)
    expect(style[`border${side}Width`]).toBe('0px');
  expect(style.borderLeftWidth).toBe('1px');
  expect(style.borderRadius).toBe('0px');
  expect(style.backgroundColor).toMatch(/^rgba\(.*, 0\)$/);

  const outer = pill.getBoundingClientRect();
  const inner = track.getBoundingClientRect();
  const edge = Number.parseFloat(getComputedStyle(pill).borderTopWidth);
  expect(outer.right - edge - inner.right).toBeCloseTo(0, 0);
  expect(outer.bottom - edge - inner.bottom).toBeCloseTo(0, 0);
  return { top: inner.top - outer.top - edge };
}

for (const [name, model] of Object.entries(states))
  for (const theme of ['light', 'dark'])
    test(`a ${name} state in a linked pill is the right segment, ${theme}`, async () => {
      document.documentElement.dataset.theme = theme;
      try {
        const container = await draw(model);
        expect(expectSegment(container).top).toBeCloseTo(0, 0);
        expect(container.textContent).toContain(model.word);
        expect(
          container.querySelector('.linked-pr .ci-label .check-glyph'),
        ).not.toBeNull();
        const { violations } = await axe.run(container, {
          rules: { region: { enabled: false } },
        });
        expect(violations).toEqual([]);
      } finally {
        delete document.documentElement.dataset.theme;
      }
    });

test('the segment holds under forced colours and on a phone', async () => {
  await page.viewport(390, 800);
  await media('forced-colors', 'active');
  try {
    for (const model of Object.values(states)) {
      const container = await draw(model);
      expect(expectSegment(container).top).toBeCloseTo(0, 0);
      container.remove();
    }
  } finally {
    await media('forced-colors', 'none');
    await page.viewport(1280, 800);
  }
});

test('a name too long for one line leaves the segment at the bottom right', async () => {
  const container = await draw(
    states.running,
    'alrayyes/a-repository-with-a-very-long-name',
  );
  (container as HTMLElement).style.width = '130px';

  expect(expectSegment(container).top).toBeGreaterThan(0);
});

test('the segment reaches the edge of the larger pill in the Related band', async () => {
  const host = await draw(states.passed);
  const pill = host.querySelector('.linked-pr') as HTMLElement;
  // The two properties RelatedBand.svelte sets for its own padding.
  pill.style.cssText =
    '--pill-pad-block: 2px; --pill-pad-inline: 10px; padding: 2px 10px; min-height: 26px; box-sizing: border-box';

  expect(expectSegment(host).top).toBeCloseTo(0, 0);
});
