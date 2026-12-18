import { describe, expect, test } from 'bun:test';
import {
  createCues,
  DURATION,
  EASE,
  ENTER_DROP_PX,
  easing,
  MOTION_CAP,
} from './motion';

// An element as far as a cue touches it: attributes, custom properties and
// a layout read that restarts a CSS animation.
function fakeElement() {
  const attrs = new Map<string, string>();
  const props = new Map<string, string>();
  let reflows = 0;
  return {
    attrs,
    props,
    reflows: () => reflows,
    el: {
      setAttribute: (name: string, value: string) => attrs.set(name, value),
      removeAttribute: (name: string) => attrs.delete(name),
      get offsetWidth() {
        reflows++;
        return 0;
      },
      style: {
        setProperty: (name: string, value: string) => props.set(name, value),
        removeProperty: (name: string) => props.delete(name),
      },
    } as unknown as HTMLElement,
  };
}

// A timer that only fires when the test moves time on.
function fakeTimers() {
  let now = 0;
  const pending: { at: number; run: () => void; id: number }[] = [];
  let ids = 0;
  return {
    after(run: () => void, ms: number) {
      const id = ++ids;
      pending.push({ at: now + ms, run, id });
      return () => {
        const i = pending.findIndex((p) => p.id === id);
        if (i >= 0) pending.splice(i, 1);
      };
    },
    advance(ms: number) {
      now += ms;
      for (const p of pending.filter((p) => p.at <= now)) {
        pending.splice(pending.indexOf(p), 1);
        p.run();
      }
    },
  };
}

describe('easing', () => {
  test('eases out normally and steps at once under reduced motion', () => {
    expect(easing(false)).toBe('cubic-bezier(0.2, 0, 0.2, 1)');
    expect(easing(true)).toBe('steps(1, end)');
  });
});

describe('row motion numbers', () => {
  test('a row enters over 250ms, leaves over 150ms and moves over 250ms', () => {
    expect([DURATION.enter, DURATION.leave, DURATION.move]).toEqual([
      250, 150, 250,
    ]);
  });

  test('a joining row drops 6px, and more than 5 rows added or removed is too many', () => {
    expect(ENTER_DROP_PX).toBe(6);
    expect(MOTION_CAP).toBe(5);
  });

  test('entering eases out and leaving eases in', () => {
    expect(EASE.out as string).toBe(easing(false));
    expect(EASE.in).toBe('cubic-bezier(0.4, 0, 1, 1)');
  });
});

describe('cues', () => {
  test('a row cue lasts 2s and a pill cue 1.2s', () => {
    expect(DURATION.rowCue).toBe(2000);
    expect(DURATION.pillCue).toBe(1200);
  });

  test('puts the mark on with its length and easing, and takes it off after', () => {
    const timers = fakeTimers();
    const cues = createCues(timers.after, () => false);
    const { el, attrs, props } = fakeElement();
    cues.play(el, 'data-cue-row', DURATION.rowCue);
    expect(attrs.get('data-cue-row')).toBe('');
    expect(props.get('--cue-ms')).toBe('2000ms');
    expect(props.get('--cue-ease')).toBe('cubic-bezier(0.2, 0, 0.2, 1)');
    timers.advance(1999);
    expect(attrs.has('data-cue-row')).toBe(true);
    timers.advance(100);
    expect(attrs.has('data-cue-row')).toBe(false);
    expect(props.size).toBe(0);
  });

  test('reduced motion asks for steps instead of a fade, for the same time', () => {
    const timers = fakeTimers();
    const cues = createCues(timers.after, () => true);
    const { el, props } = fakeElement();
    cues.play(el, 'data-cue-pill', DURATION.pillCue);
    expect(props.get('--cue-ease')).toBe('steps(1, end)');
    expect(props.get('--cue-ms')).toBe('1200ms');
  });

  test('a second cue restarts the first: the mark is lifted, laid out, put back', () => {
    const timers = fakeTimers();
    const cues = createCues(timers.after, () => false);
    const { el, attrs, reflows } = fakeElement();
    cues.play(el, 'data-cue-pill', 1200);
    timers.advance(1000);
    cues.play(el, 'data-cue-pill', 1200);
    expect(reflows()).toBe(2);
    timers.advance(1000);
    expect(attrs.has('data-cue-pill')).toBe(true);
    timers.advance(300);
    expect(attrs.has('data-cue-pill')).toBe(false);
  });

  test('two marks on one element run on their own clocks', () => {
    const timers = fakeTimers();
    const cues = createCues(timers.after, () => false);
    const { el, attrs } = fakeElement();
    cues.play(el, 'data-cue-row', 2000);
    cues.play(el, 'data-cue-pill', 1200);
    timers.advance(1300);
    expect(attrs.has('data-cue-pill')).toBe(false);
    expect(attrs.has('data-cue-row')).toBe(true);
  });
});
