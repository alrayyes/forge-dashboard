/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import { watchConfirmPause } from './confirm-pause';

// The countdown on an armed confirm step waits while the pointer is over the
// group or keyboard focus is in it. Bun has no DOM, so the document, the group
// and the targets are stand-ins.

type Listener = (e: never) => void;
function setup(options: { inGroup?: (t: unknown) => boolean } = {}) {
  const listeners: { type: string; fn: Listener }[] = [];
  const calls: string[] = [];
  const doc = {
    addEventListener: (type: string, fn: Listener) => {
      listeners.push({ type, fn });
    },
  } as unknown as Document;
  const inGroup = options.inGroup ?? ((t: unknown) => t === 'in');
  const group = { hover: false, focusVisible: false };
  let armed: typeof group | null = group;
  const watch = watchConfirmPause(doc, {
    inArmedGroup: (t) => inGroup(t),
    armedGroup: () =>
      armed
        ? ({
            matches: (s: string) => s === ':hover' && armed?.hover,
            querySelector: (s: string) =>
              s === ':focus-visible' && armed?.focusVisible ? {} : null,
          } as unknown as Element)
        : null,
    pause: () => calls.push('pause'),
    resume: () => calls.push('resume'),
  });
  return {
    watch,
    calls,
    group,
    disarm: () => {
      armed = null;
    },
    types: () => listeners.map((l) => l.type),
    fire(type: string, event: object) {
      for (const l of listeners) if (l.type === type) l.fn(event as never);
    },
  };
}
const focusTarget = (focusVisible: boolean) => ({
  matches: (s: string) => s === ':focus-visible' && focusVisible,
});

describe('watchConfirmPause', () => {
  test('listens for the four pointer and focus events', () => {
    expect(setup().types()).toEqual([
      'pointerover',
      'pointerout',
      'focusin',
      'focusout',
    ]);
  });

  test('pointer entering the group pauses', () => {
    const s = setup();
    s.fire('pointerover', { target: 'in' });
    expect(s.calls).toEqual(['pause']);
  });

  test('pointer entering elsewhere does nothing', () => {
    const s = setup();
    s.fire('pointerover', { target: 'out' });
    expect(s.calls).toEqual([]);
  });

  test('pointer leaving to outside the group resumes', () => {
    const s = setup();
    s.fire('pointerover', { target: 'in' });
    s.fire('pointerout', { relatedTarget: 'out' });
    expect(s.calls).toEqual(['pause', 'resume']);
  });

  test('pointer moving within the group keeps it paused', () => {
    const s = setup();
    s.fire('pointerover', { target: 'in' });
    s.fire('pointerout', { relatedTarget: 'in' });
    expect(s.calls).toEqual(['pause']);
  });

  test('focus from a mouse click (not focus-visible) does not pause', () => {
    const inGroup = (t: unknown) => t === inside;
    const inside = focusTarget(false);
    const s = setup({ inGroup });
    s.fire('focusin', { target: inside });
    expect(s.calls).toEqual([]);
  });

  test('focus-visible inside the group pauses; leaving resumes', () => {
    const inside = focusTarget(true);
    const s = setup({ inGroup: (t) => t === inside });
    s.fire('focusin', { target: inside });
    s.fire('focusout', { relatedTarget: 'out' });
    expect(s.calls).toEqual(['pause', 'resume']);
  });

  test('focus moving within the group keeps it paused', () => {
    const inside = focusTarget(true);
    const s = setup({ inGroup: (t) => t === inside });
    s.fire('focusin', { target: inside });
    s.fire('focusout', { relatedTarget: inside });
    expect(s.calls).toEqual(['pause']);
  });

  test('hover and focus are held apart: losing one keeps the pause', () => {
    const inside = focusTarget(true);
    const s = setup({ inGroup: (t) => t === inside || t === 'in' });
    s.fire('pointerover', { target: 'in' });
    s.fire('focusin', { target: inside });
    s.fire('pointerout', { relatedTarget: 'out' });
    s.fire('focusout', { relatedTarget: 'out' });
    expect(s.calls).toEqual(['pause', 'pause', 'pause', 'resume']);
  });

  test('read takes both flags from the armed group', () => {
    const s = setup();
    s.group.hover = true;
    s.watch.read();
    s.group.hover = false;
    s.group.focusVisible = true;
    s.watch.read();
    s.group.focusVisible = false;
    s.watch.read();
    expect(s.calls).toEqual(['pause', 'pause', 'resume']);
  });

  test('read with no armed group resumes', () => {
    const s = setup();
    s.disarm();
    s.watch.read();
    expect(s.calls).toEqual(['resume']);
  });

  test('read replaces what the events had set', () => {
    const s = setup();
    s.fire('pointerover', { target: 'in' });
    s.watch.read();
    expect(s.calls).toEqual(['pause', 'resume']);
  });
});
