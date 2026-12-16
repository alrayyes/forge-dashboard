import { afterEach, expect, test } from 'vitest';
import { cdp } from 'vitest/browser';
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
