import axe from 'axe-core';
import { afterEach, expect, test } from 'vitest';
import { createTitleHover } from '#lib/title-hover.js';
import { createRowCells } from './index.js';
import { pullRow } from './pull-row-fixture.js';
import { createRowMotion } from './row-motion.js';

// Real rows in a real browser: the Web Animations API plays what the planner
// chose, a leaving row is a ghost that goes away, and what stays is accessible.

const cells = createRowCells({
  ago: () => 'now',
  titleHover: createTitleHover(),
  prefetch: { enter: () => {}, leave: () => {} },
});
const key = (n: number) => `github:demo-owner/demo-repo#${n}`;

function setup(numbers: number[]) {
  const el = document.createElement('div');
  el.id = 'pr-rows';
  document.body.appendChild(el);
  const list = cells.pullList<never>(el);
  const draw = (ns: number[]) =>
    list.draw(
      ns.map((n) => {
        const part = pullRow(n, {});
        part.row.rowKey = key(n);
        return part;
      }),
      { oneLine: false, phone: false },
    );
  draw(numbers);
  return { el, draw };
}

const change = (added: number[], removed: number[]) => ({
  added: new Set(added.map(key)),
  removed: new Set(removed.map(key)),
});
const rowOf = (el: Element, n: number) =>
  el.querySelector<HTMLElement>(`[data-pr-key="${key(n)}"]`);

afterEach(() => {
  cells.destroy();
  document.body.replaceChildren();
});

test('a row that joins fades in over 250ms and a leaving row is a ghost that goes', async () => {
  const { el, draw } = setup([1, 2]);
  const motion = createRowMotion({ reduced: () => false });
  motion.pulls(change([3], [1]), () => draw([2, 3]));

  const entering = rowOf(el, 3)?.getAnimations() ?? [];
  expect(entering).toHaveLength(1);
  expect(entering[0]?.effect?.getTiming().duration).toBe(250);

  const ghost = el.querySelector<HTMLElement>('[data-leaving]');
  expect(ghost?.getAttribute('aria-hidden')).toBe('true');
  expect(ghost?.hasAttribute('inert')).toBe(true);
  await Promise.all(ghost?.getAnimations().map((a) => a.finished) ?? []);
  await new Promise((r) => setTimeout(r, 0));
  expect(el.querySelector('[data-leaving]')).toBeNull();
});

test('reduced motion draws the rows and plays nothing', () => {
  const { el, draw } = setup([1, 2]);
  createRowMotion({ reduced: () => true }).pulls(change([3], [1]), () =>
    draw([2, 3]),
  );
  expect(el.getAnimations({ subtree: true })).toHaveLength(0);
  expect(el.querySelector('[data-leaving]')).toBeNull();
  expect(rowOf(el, 3)).not.toBeNull();
});

test('more than five rows changing plays nothing', () => {
  const { el, draw } = setup([1]);
  createRowMotion({ reduced: () => false }).pulls(
    change([2, 3, 4, 5, 6, 7], []),
    () => draw([1, 2, 3, 4, 5, 6, 7]),
  );
  expect(el.getAnimations({ subtree: true })).toHaveLength(0);
});

test('the list has no accessibility violations once the motion ends', async () => {
  const { el, draw } = setup([1, 2]);
  createRowMotion({ reduced: () => false }).pulls(change([3], [1]), () =>
    draw([2, 3]),
  );
  await Promise.all(el.getAnimations({ subtree: true }).map((a) => a.finished));
  await new Promise((r) => setTimeout(r, 0));
  const results = await axe.run(el, { rules: { region: { enabled: false } } });
  expect(results.violations).toEqual([]);
});
