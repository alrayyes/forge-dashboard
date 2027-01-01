import axe from 'axe-core';
import { afterEach, expect, test } from 'vitest';
import { createTitleHover } from '#lib/ui/title-hover.js';
import { createRowCells, type IssuePart } from './index.js';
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

const settled = async (el: Element) => {
  await Promise.all(el.getAnimations({ subtree: true }).map((a) => a.finished));
  await new Promise((r) => setTimeout(r, 0));
};
const duration = (a: Animation) => a.effect?.getTiming().duration;
const atRest = (row: HTMLElement | null) =>
  row !== null &&
  row.getAnimations().length === 0 &&
  getComputedStyle(row).transform === 'none';

test('a leaving row fades for 150ms, the rows below glide for 250ms, and all end at rest', async () => {
  const { el, draw } = setup([1, 2, 3]);
  createRowMotion({ reduced: () => false }).pulls(change([], [1]), () =>
    draw([2, 3]),
  );

  const ghost = el.querySelector<HTMLElement>('[data-leaving]');
  expect(ghost?.getAnimations().map(duration)).toEqual([150]);
  expect(rowOf(el, 2)?.getAnimations().map(duration)).toEqual([250]);
  expect(rowOf(el, 3)?.getAnimations().map(duration)).toEqual([250]);

  await settled(el);
  expect(el.querySelector('[data-leaving]')).toBeNull();
  expect(atRest(rowOf(el, 2))).toBe(true);
  expect(atRest(rowOf(el, 3))).toBe(true);
});

test('a row that joins ends at rest, with its opacity and place untouched', async () => {
  const { el, draw } = setup([1, 2]);
  createRowMotion({ reduced: () => false }).pulls(change([3], []), () =>
    draw([1, 2, 3]),
  );
  await settled(el);
  const row = rowOf(el, 3);
  expect(atRest(row)).toBe(true);
  expect(row && getComputedStyle(row).opacity).toBe('1');
});

function issueRow(n: number): IssuePart<never> {
  const item = {
    forge: 'github',
    repo: 'demo-owner/demo-repo',
    number: n,
    title: `Issue ${n}`,
    labels: [],
    author: 'demo-user',
    authorUrl: 'https://example.com/demo-user',
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-02T00:00:00Z',
  };
  return {
    kind: 'row',
    row: {
      rowKey: key(n),
      item,
      logoUrl: undefined,
      triggerId: `details-trigger-${n}`,
      detailsRef: {
        forge: 'github',
        repo: 'demo-owner/demo-repo',
        subject: 'issue',
        number: n,
      },
      pills: [],
      onOpen: () => {},
      onOpenLinked: () => {},
    },
  } as unknown as IssuePart<never>;
}

test('the issue list enters, leaves and glides too, and ends at rest', async () => {
  const el = document.createElement('div');
  el.id = 'issue-rows';
  document.body.appendChild(el);
  const list = cells.issueList<never>(el);
  const draw = (ns: number[]) => list.draw(ns.map(issueRow));
  draw([1, 2, 3]);
  const issueRowOf = (n: number) =>
    el.querySelector<HTMLElement>(`[data-issue-key="${key(n)}"]`);

  createRowMotion({ reduced: () => false }).issues(change([4], [1]), () =>
    draw([2, 3, 4]),
  );

  expect(
    el.querySelector('[data-leaving]')?.getAnimations().map(duration),
  ).toEqual([150]);
  expect(issueRowOf(4)?.getAnimations().map(duration)).toEqual([250]);
  expect(issueRowOf(2)?.getAnimations().map(duration)).toEqual([250]);

  await settled(el);
  expect(el.querySelector('[data-leaving]')).toBeNull();
  for (const n of [2, 3, 4]) expect(atRest(issueRowOf(n))).toBe(true);
});

test('on a 390px card the ghost fades where the card stood, at its width', async () => {
  const el = document.createElement('div');
  el.id = 'pr-rows';
  el.style.width = '390px';
  document.body.appendChild(el);
  const list = cells.pullList<never>(el);
  const draw = (ns: number[]) =>
    list.draw(
      ns.map((n) => {
        const part = pullRow(n, {});
        part.row.rowKey = key(n);
        return part;
      }),
      { oneLine: false, phone: true },
    );
  draw([1, 2, 3]);
  const was = rowOf(el, 2)?.getBoundingClientRect();

  createRowMotion({ reduced: () => false }).pulls(change([], [2]), () =>
    draw([1, 3]),
  );

  const ghost = el.querySelector<HTMLElement>('[data-leaving]');
  const at = ghost?.getBoundingClientRect();
  expect(at?.top).toBeCloseTo(was?.top ?? -1, 0);
  expect(at?.left).toBeCloseTo(was?.left ?? -1, 0);
  expect(at?.width).toBeCloseTo(was?.width ?? -1, 0);
  expect(el.scrollWidth).toBeLessThanOrEqual(el.clientWidth);
  await settled(el);
  expect(el.querySelector('[data-leaving]')).toBeNull();
});
