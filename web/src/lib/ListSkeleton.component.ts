import axe from 'axe-core';
import { afterEach, expect, test } from 'vitest';
import { render } from 'vitest-browser-svelte';
import ListSkeleton from './ListSkeleton.svelte';

// The placeholder bars must show against what they sit on at every frame of
// the shimmer, and without it (#1770). These were the checks in
// tests/branches-skeleton-contrast.spec.ts. Every list page draws this one
// component inside the same `.list-region`, so one run covers them all.

afterEach(() => {
  document.body.replaceChildren();
  document.documentElement.removeAttribute('data-theme');
});

type RGBA = [number, number, number, number];
const parse = (s: string): RGBA[] =>
  [...s.matchAll(/rgba?\(([^)]+)\)/g)].map((m) => {
    const p = m[1]
      .split(/[ ,/]+/)
      .filter(Boolean)
      .map(Number);
    return [p[0], p[1], p[2], p[3] ?? 1];
  });
const lum = ([r, g, b]: RGBA) => {
  const f = (v: number) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
};
const ratio = (a: RGBA, b: RGBA) => {
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

// The lowest contrast between any colour a bar takes (a gradient's stops, or
// its plain fill) and the first opaque background behind it.
function dimmestContrast(bar: Element): number {
  let backdrop: RGBA = [255, 255, 255, 1];
  for (let el = bar.parentElement; el; el = el.parentElement) {
    const c = parse(getComputedStyle(el).backgroundColor)[0];
    if (c && c[3] === 1) {
      backdrop = c;
      break;
    }
  }
  const style = getComputedStyle(bar);
  const stops = parse(
    style.backgroundImage !== 'none'
      ? style.backgroundImage
      : style.backgroundColor,
  );
  return Math.min(...stops.map((s) => ratio(s, backdrop)));
}

function draw(scheme: string) {
  document.documentElement.setAttribute('data-theme', scheme);
  // The list sits in the board's panel, which is what the bars are read against.
  const board = document.body.appendChild(document.createElement('section'));
  board.className = 'board';
  const region = board.appendChild(document.createElement('div'));
  region.className = 'list-region';
  region.setAttribute('aria-busy', 'true');
  return render(ListSkeleton, { target: region });
}

for (const scheme of ['light', 'dark']) {
  test(`the bars show at every frame of the shimmer, ${scheme}`, async () => {
    await draw(scheme);
    const bars = [...document.querySelectorAll('.skeleton-bar')];
    expect(bars.length).toBeGreaterThan(0);
    // The shimmer is on: the bar's colours are a gradient's stops.
    expect(getComputedStyle(bars[0]).backgroundImage).toMatch(/gradient/);
    for (const bar of bars) {
      expect(dimmestContrast(bar)).toBeGreaterThan(1.03);
    }
  });
}

// Under reduced motion the stylesheet drops the gradient and keeps the plain
// fill. The run cannot emulate the media query, so take the gradient off the
// bar by hand, which is exactly what that query leaves.
for (const scheme of ['light', 'dark']) {
  test(`the plain fill shows without the shimmer, ${scheme}`, async () => {
    await draw(scheme);
    for (const bar of document.querySelectorAll<HTMLElement>('.skeleton-bar')) {
      bar.style.background = 'var(--neutral-bg)';
      expect(getComputedStyle(bar).backgroundImage).toBe('none');
      expect(dimmestContrast(bar)).toBeGreaterThan(1.03);
    }
  });
}

for (const scheme of ['light', 'dark']) {
  test(`the placeholders pass axe, ${scheme}`, async () => {
    await draw(scheme);
    const { violations } = await axe.run(document.body, {
      runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'],
    });
    expect(violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
  });
}
