import axe from 'axe-core';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { page } from 'vitest/browser';

// The page column stops at 1400px, so a status stays near the name it belongs
// to on a wide screen (#6144). The header and lists sit in .wrap, and the
// Branches page reads the same --wrap-max.

let column: HTMLDivElement;

beforeEach(() => {
  column = document.createElement('div');
  column.className = 'wrap';
  column.innerHTML = '<p>demo/app</p>';
  document.body.append(column);
});

afterEach(() => {
  column.remove();
});

const room = () => {
  const body = getComputedStyle(document.body);
  return (
    document.body.clientWidth -
    Number.parseFloat(body.paddingLeft) -
    Number.parseFloat(body.paddingRight)
  );
};

for (const [width, expected] of [
  [390, 'all'],
  [768, 'all'],
  [820, 'all'],
  [1280, 1220],
  [1440, 1296],
  [1920, 1400],
  [3440, 1400],
] as const) {
  test(`at ${width}px the column is ${expected === 'all' ? 'the whole page' : `${expected}px`}, centred`, async () => {
    await page.viewport(width, 900);

    const box = column.getBoundingClientRect();
    expect(box.width).toBeCloseTo(expected === 'all' ? room() : expected, 0);
    const right = document.body.clientWidth - box.right;
    expect(Math.abs(box.left - right)).toBeLessThanOrEqual(1);
  });
}

for (const theme of ['light', 'dark'] as const) {
  test(`the capped column has no axe violations in ${theme}`, async () => {
    await page.viewport(1920, 900);
    document.documentElement.dataset.theme = theme;
    expect((await axe.run(column)).violations).toEqual([]);
    delete document.documentElement.dataset.theme;
  });
}
