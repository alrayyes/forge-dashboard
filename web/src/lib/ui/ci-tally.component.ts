import axe from 'axe-core';
import { afterEach, expect, test, vi } from 'vitest';
import { cdp, page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import CiTally from './CiTally.svelte';
import { ciPillModel } from './ci-pill-model.js';

const { tally } = ciPillModel({
  cls: 'failure',
  glyph: 'failure',
  word: 'Failed',
  counts: { passed: 8, running: 0, waiting: 0, failed: 3 },
});

afterEach(() => document.body.replaceChildren());

test('draws a glyph and a number for each state, hidden from a screen reader', async () => {
  const { container } = await render(CiTally, { tally });
  const drawn = container.querySelector('.ci-tally-marks') as HTMLElement;

  expect(drawn.getAttribute('aria-hidden')).toBe('true');
  expect(
    [...drawn.querySelectorAll('.ci-tally-item')].map(
      (e) =>
        `${e.getAttribute('data-kind')}|${e.querySelector('svg')?.getAttribute('data-glyph')}|${e.textContent?.trim()}`,
    ),
  ).toEqual(['failed|cross|3', 'passed|check|8']);
});

test('says the counts once, in words', async () => {
  const { container } = await render(CiTally, { tally });

  expect(container.querySelector('.sr-only')?.textContent).toBe(
    'Checks: 3 failed, 8 passed',
  );
});

test('draws nothing without a tally', async () => {
  const { container } = await render(CiTally, { tally: undefined });

  expect(container.textContent?.trim()).toBe('');
  expect(container.querySelector('.ci-tally')).toBeNull();
});

test('keeps each glyph and number visible under forced colours', async () => {
  const { container } = await render(CiTally, { tally });
  const items = [...container.querySelectorAll('.ci-tally-item')];
  const stateColours = items.map((e) => getComputedStyle(e).color);

  await cdp().send('Emulation.setEmulatedMedia', {
    features: [{ name: 'forced-colors', value: 'active' }],
  });
  try {
    expect(matchMedia('(forced-colors: active)').matches).toBe(true);
    // The state colours give way to system ones, so colour is no cue here.
    for (const [i, item] of items.entries()) {
      expect(getComputedStyle(item).color).not.toBe(stateColours[i]);
      const glyph = item.querySelector('svg') as SVGElement;
      const box = glyph.getBoundingClientRect();
      expect(getComputedStyle(glyph).display).not.toBe('none');
      expect(box.width).toBeGreaterThan(0);
      expect(item.textContent?.trim()).toMatch(/^\d+$/);
    }
    // Glyph and number still tell the states apart.
    const seen = items.map(
      (e) =>
        `${e.querySelector('svg')?.getAttribute('data-glyph')}|${e.textContent?.trim()}`,
    );
    expect(new Set(seen).size).toBe(items.length);
  } finally {
    await cdp().send('Emulation.setEmulatedMedia', {
      features: [{ name: 'forced-colors', value: 'none' }],
    });
  }
});
// The counts open the pipeline like the pill beside them (#8351). The pill
// stays the keyboard's control, so the counts take no focus.
const mixed = ciPillModel({
  cls: 'failure',
  glyph: 'failure',
  word: 'Failed',
  counts: { passed: 8, running: 0, waiting: 0, failed: 3 },
}).tally;

test('a click on the counts opens the pipeline once', async () => {
  const onopen = vi.fn();
  const { container } = await render(CiTally, { tally: mixed, onopen });

  await userEvent.click(container.querySelector('.ci-tally') as HTMLElement);

  expect(onopen).toHaveBeenCalledTimes(1);
  expect(onopen.mock.calls[0][0]).toBe(container.querySelector('.ci-tally'));
});

test('the counts are no second tab stop and keep their words', async () => {
  const { container } = await render(CiTally, {
    tally: mixed,
    onopen: vi.fn(),
  });
  const counts = container.querySelector('.ci-tally') as HTMLElement;

  expect(counts.tagName).toBe('SPAN');
  expect(counts.hasAttribute('tabindex')).toBe(false);
  expect(getComputedStyle(counts).cursor).toBe('pointer');
  expect(counts.querySelector('.sr-only')?.textContent).toBe(
    'Checks: 3 failed, 8 passed',
  );
});

test('without an opener a click does nothing and the cursor stays', async () => {
  const { container } = await render(CiTally, { tally: mixed });
  const counts = container.querySelector('.ci-tally') as HTMLElement;

  expect(getComputedStyle(counts).cursor).not.toBe('pointer');
});

test('on a phone the counts are a 44px target', async () => {
  await page.viewport(390, 800);
  const { container } = await render(CiTally, {
    tally: mixed,
    onopen: vi.fn(),
  });
  const box = (
    container.querySelector('.ci-tally') as HTMLElement
  ).getBoundingClientRect();

  expect(box.height).toBeGreaterThanOrEqual(44);
});

test.each([390, 1280])(
  'at %ipx the counts have no axe violations',
  async (width) => {
    await page.viewport(width, 800);
    const { container } = await render(CiTally, {
      tally: mixed,
      onopen: vi.fn(),
    });

    expect((await axe.run(container)).violations).toEqual([]);
  },
);
