import { afterEach, expect, test } from 'vitest';
import { createMarkFlash } from './mark-flash.js';
import { DURATION } from './motion.js';

// The marks flash once, after the typing pauses (#8468).

afterEach(() => document.body.replaceChildren());

function setUp(reduced = false) {
  document.body.innerHTML = '<mark class="search-mark">a</mark>';
  const mark = document.querySelector('mark') as HTMLElement;
  let pending: { run: () => void; ms: number } | undefined;
  const typed = createMarkFlash({
    after: (run, ms) => {
      pending = { run, ms };
      return () => {
        pending = undefined;
      };
    },
    reduced: () => reduced,
  });
  return { mark, typed, pending: () => pending };
}

test('a mark flashes 200ms after the last letter, for 450ms', () => {
  const { mark, typed, pending } = setUp();
  typed();
  typed();
  expect(mark.hasAttribute('data-flash')).toBe(false);
  expect(pending()?.ms).toBe(200);
  pending()?.run();
  expect(mark.hasAttribute('data-flash')).toBe(true);
  expect(mark.style.getPropertyValue('--cue-ms')).toBe(
    `${DURATION.markFlash}ms`,
  );
  expect(DURATION.markFlash).toBe(450);
});

test('a mark drawn after the pause does not flash', () => {
  const { typed, pending } = setUp();
  typed();
  pending()?.run();
  const later = document.body.appendChild(document.createElement('mark'));
  later.className = 'search-mark';
  expect(later.hasAttribute('data-flash')).toBe(false);
});

test('nothing flashes under reduced motion', () => {
  const { mark, typed, pending } = setUp(true);
  typed();
  pending()?.run();
  expect(mark.hasAttribute('data-flash')).toBe(false);
});
