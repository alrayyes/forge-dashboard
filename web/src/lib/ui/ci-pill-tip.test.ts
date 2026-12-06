/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import { ciTipState, tipPlacement } from './ci-pill-tip';

// When the popover is open, and where it sits (#6059). It opens on hover and
// on keyboard focus, closes on Escape, and Escape keeps it shut for as long as
// the pointer or focus stays (WCAG 1.4.13).
const watch = () => {
  const seen: boolean[] = [];
  const state = ciTipState((open) => seen.push(open));

  return { state, seen };
};

describe('ciTipState', () => {
  test('opens on hover and closes when the pointer leaves', () => {
    const { state, seen } = watch();

    state.hover(true);
    state.hover(false);

    expect(seen).toEqual([true, false]);
  });

  test('opens on keyboard focus and closes on blur', () => {
    const { state, seen } = watch();

    state.focus(true);
    state.focus(false);

    expect(seen).toEqual([true, false]);
  });

  test('stays open while either the pointer or focus is still there', () => {
    const { state, seen } = watch();

    state.hover(true);
    state.focus(true);
    state.hover(false);

    expect(seen).toEqual([true]);
    state.focus(false);
    expect(seen).toEqual([true, false]);
  });

  test('says nothing when nothing changes', () => {
    const { state, seen } = watch();

    state.hover(false);
    state.hover(true);
    state.hover(true);

    expect(seen).toEqual([true]);
  });

  test('Escape closes it and reports that it did', () => {
    const { state, seen } = watch();
    state.hover(true);

    expect(state.escape()).toBe(true);
    expect(seen).toEqual([true, false]);
  });

  test('Escape with nothing open is not taken, so the dialog gets it', () => {
    const { state } = watch();

    expect(state.escape()).toBe(false);
  });

  test('stays shut after Escape while the pointer or focus remains', () => {
    const { state, seen } = watch();
    state.hover(true);
    state.focus(true);
    state.escape();

    state.hover(false);
    state.hover(true);

    expect(seen).toEqual([true, false]);
  });

  test('opens again once both have left and one comes back', () => {
    const { state, seen } = watch();
    state.hover(true);
    state.escape();
    state.hover(false);

    state.hover(true);

    expect(seen).toEqual([true, false, true]);
  });
});

describe('tipPlacement', () => {
  const viewport = { width: 375, height: 700 };
  const box = (left: number, top: number, width = 200, height = 80) => ({
    left,
    top,
    right: left + width,
    bottom: top + height,
    width,
    height,
  });

  test('stays where it is when it fits', () => {
    expect(tipPlacement(box(10, 100), viewport, 24)).toEqual({
      shift: 0,
      above: false,
    });
  });

  test('shifts left to stay inside the right edge', () => {
    // Right edge at 350 + 200 = 550; the viewport ends at 375, less an 8px margin.
    expect(tipPlacement(box(350, 100), viewport, 24).shift).toBe(-183);
  });

  test('shifts right to stay inside the left edge', () => {
    expect(tipPlacement(box(-20, 100), viewport, 24).shift).toBe(28);
  });

  test('flips above the pill when it would run off the bottom', () => {
    expect(tipPlacement(box(10, 650), viewport, 24).above).toBe(true);
  });

  test('stays below when there is no more room above', () => {
    expect(tipPlacement(box(10, 20, 200, 800), viewport, 24).above).toBe(false);
  });
});
