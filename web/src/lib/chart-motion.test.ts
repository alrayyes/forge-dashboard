import { expect, test } from 'bun:test';
import { createMotion, type Shown } from './chart-motion';

// A clock that only moves when the test says so, a frame every 10ms.
function fakeClock() {
  let now = 0;
  let next: (() => void) | null = null;
  return {
    now: () => now,
    frame: (run: () => void) => {
      next = run;
      return () => {
        next = null;
      };
    },
    advance(ms: number) {
      for (let left = ms; left > 0; left -= 10) {
        now += Math.min(10, left);
        const run = next;
        next = null;
        run?.();
      }
    },
    idle: () => next === null,
  };
}

function setup(reduced = false) {
  const clock = fakeClock();
  let shown: Shown = { bars: {}, texts: {} };
  const motion = createMotion(
    (next) => {
      shown = next;
    },
    clock,
    () => reduced,
  );
  return { clock, motion, shown: () => shown };
}

const target = (bar: number, text: string) => ({
  bars: { a: bar },
  texts: { n: text },
});

test('a first draw grows bars and counts numbers together over 450ms', () => {
  const { clock, motion, shown } = setup();
  motion.draw('30', target(100, '40 days'));
  expect(shown()).toEqual(target(0, '0 days'));

  clock.advance(220);
  expect(shown().bars.a).toBeGreaterThan(50);
  expect(shown().bars.a).toBeLessThan(100);
  expect(shown().texts.n).not.toBe('40 days');

  clock.advance(220);
  expect(shown().bars.a).toBeLessThan(100);
  clock.advance(10);
  expect(shown()).toEqual(target(100, '40 days'));
  expect(clock.idle()).toBe(true);
});

test('a change of period or filter animates over 300ms from what is shown', () => {
  const { clock, motion, shown } = setup();
  motion.draw('30', target(100, '40'));
  clock.advance(450);

  motion.draw('7', target(20, '8'));
  expect(shown()).toEqual(target(100, '40'));
  clock.advance(290);
  expect(shown().bars.a).toBeGreaterThan(20);
  clock.advance(10);
  expect(shown()).toEqual(target(20, '8'));
});

test('a live update slides the bars and switches the numbers at once', () => {
  const { clock, motion, shown } = setup();
  motion.draw('30', target(100, '40'));
  clock.advance(450);

  motion.draw('30', target(50, '41'));
  expect(shown()).toEqual(target(100, '41'));
  clock.advance(100);
  expect(shown().bars.a).toBeLessThan(100);
  expect(shown().bars.a).toBeGreaterThan(50);
  expect(shown().texts.n).toBe('41');
  clock.advance(200);
  expect(shown()).toEqual(target(50, '41'));
});

test('the same answer again does not restart a running draw', () => {
  const { clock, motion, shown } = setup();
  motion.draw('30', target(100, '40'));
  clock.advance(200);
  const midway = shown();
  motion.draw('30', target(100, '40'));
  expect(shown()).toEqual(midway);
  clock.advance(250);
  expect(shown()).toEqual(target(100, '40'));
});

test('with reduced motion the final values show at once and nothing moves', () => {
  const { clock, motion, shown } = setup(true);
  for (const [view, bar, text] of [
    ['30', 100, '40'],
    ['7', 20, '8'],
    ['7', 30, '9'],
  ] as const) {
    motion.draw(view, target(bar, text));
    expect(shown()).toEqual(target(bar, text));
    expect(clock.idle()).toBe(true);
  }
});

test('an empty answer is not the first draw', () => {
  const { clock, motion, shown } = setup();
  motion.draw('30', { bars: {}, texts: {} });
  motion.draw('30', target(100, '40'));
  clock.advance(300);
  expect(shown().bars.a).toBeLessThan(100);
  clock.advance(150);
  expect(shown()).toEqual(target(100, '40'));
});

test('a number keeps its decimals, a new unit counts from zero, words stay', () => {
  const { clock, motion, shown } = setup();
  motion.draw('30', { bars: {}, texts: { d: '2.5', s: '30 hours' } });
  clock.advance(100);
  expect(shown().texts.d).toMatch(/^\d\.\d$/);
  expect(shown().texts.d).not.toBe('2.5');
  clock.advance(350);

  motion.draw('7', { bars: {}, texts: { d: '2.5', s: '4 days' } });
  expect(shown().texts.s).toBe('0 days');
  motion.draw('9', { bars: {}, texts: { d: '2.5', s: 'Under 1 hour' } });
  expect(shown().texts.s).toBe('Under 1 hour');
});

test('stop ends the frames', () => {
  const { clock, motion } = setup();
  motion.draw('30', target(100, '40'));
  motion.stop();
  expect(clock.idle()).toBe(true);
});
