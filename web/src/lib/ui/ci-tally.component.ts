import { afterEach, expect, test } from 'vitest';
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
