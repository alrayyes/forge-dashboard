import axe from 'axe-core';
import { afterEach, expect, test } from 'vitest';
import { cues } from '#lib/ui/motion.js';
import { createTitleHover } from '#lib/ui/title-hover.js';
import { markChanges, markLanded } from './change-cue.js';
import { createRowCells } from './index.js';
import { pullRow } from './pull-row-fixture.js';

// The marks land on the elements the row really draws: its own element, and
// the pill that changed, found by what the pill is. The fade itself is the
// stylesheet's, so these look at the marks, not at the colours.

const cells = createRowCells({
  ago: () => 'now',
  titleHover: createTitleHover(),
  prefetch: { enter: () => {}, leave: () => {} },
});

const KEY = 'github:demo-owner/demo-repo#7';
const label = (name: string) => ({ name, color: 'd73a4a' });

function drawPull(
  labels = [label('Bug')],
  chips = [{ name: 'draft', label: 'Draft' }],
) {
  const el = document.createElement('div');
  el.id = 'pr-rows';
  document.body.appendChild(el);
  const part = pullRow(7, { chips });
  part.row.rowKey = KEY;
  part.row.item = { ...part.row.item, labels };
  cells.pullList<never>(el).draw([part], { oneLine: false, phone: false });
  return el.querySelector('.row') as HTMLElement;
}

const marks = (el: Element, mark: string) =>
  [...el.querySelectorAll(`[${mark}]`)].map((e) => e.className.split(' ')[0]);

afterEach(() => {
  cells.destroy();
  document.body.replaceChildren();
});

test('a row whose labels changed gets the row mark and a ring on the new chip', () => {
  const row = drawPull([label('Bug'), label('P1'), label('P2')]);
  markChanges(document, [
    { key: KEY, fields: ['labels'], labelsAdded: ['P1'] },
  ]);
  expect(row.hasAttribute('data-cue-row')).toBe(true);
  expect(
    [...row.querySelectorAll('[data-cue-pill]')].map((e) =>
      e.textContent?.trim(),
    ),
  ).toEqual(['P1']);
});

test('a new label hidden behind the +N rings the +N', () => {
  const row = drawPull([label('A'), label('B'), label('C')]);
  markChanges(document, [{ key: KEY, fields: ['labels'], labelsAdded: ['C'] }]);
  expect(marks(row, 'data-cue-pill')).toEqual(['label-more']);
});

test('a CI-only change rings the CI pill and leaves the row alone', () => {
  const row = drawPull();
  markChanges(document, [
    { key: KEY, fields: ['ci', 'checks', 'status'], labelsAdded: [] },
  ]);
  expect(row.hasAttribute('data-cue-row')).toBe(false);
  // The ring goes on the drawn capsule, not the wider square button around it.
  expect(marks(row, 'data-cue-pill')).toEqual(['ci-track']);
  expect(
    row.querySelector('.ci-pill > [data-cue-pill], .ci-pill [data-cue-pill]'),
  ).not.toBeNull();
});

const kept = { autoUpdate: { enabled: true, source: 'page' } };
const free = { autoUpdate: { enabled: false, source: 'repo' } };

// A page-wide switch moves every row at once, which the switch already says
// (#8611).
test.each([
  { turned: 'on', before: free, after: kept },
  { turned: 'off', before: kept, after: free },
])('a page-wide switch turned $turned marks no row', ({ before, after }) => {
  const row = drawPull();
  markLanded([{ key: KEY, fields: ['autoUpdate'], before, after }]);
  expect(row.hasAttribute('data-cue-row')).toBe(false);
});

test('a row that changed otherwise is still marked under a page-wide switch', () => {
  const row = drawPull();
  markLanded([
    { key: KEY, fields: ['autoUpdate', 'title'], before: free, after: kept },
  ]);
  expect(row.hasAttribute('data-cue-row')).toBe(true);
});

test("a row's own auto-update choice still marks it", () => {
  const row = drawPull();
  const own = { autoUpdate: { enabled: true, source: 'pullRequest' } };
  markLanded([{ key: KEY, fields: ['autoUpdate'], before: free, after: own }]);
  expect(row.hasAttribute('data-cue-row')).toBe(true);
});

test('the cue tint is a shadow layer, so a hover background is not overridden', () => {
  const row = drawPull();
  markChanges(document, [{ key: KEY, fields: ['title'], labelsAdded: [] }]);
  const keyframes = [...document.styleSheets]
    .flatMap((s) => [...s.cssRules])
    .find((r) => r instanceof CSSKeyframesRule && r.name === 'cue-row');
  expect(row.hasAttribute('data-cue-row')).toBe(true);
  if (keyframes) {
    for (const frame of (keyframes as CSSKeyframesRule).cssRules)
      expect(
        (frame as CSSKeyframeRule).style.getPropertyValue('background-color'),
      ).toBe('');
  }
});

test('a row that is not on screen is skipped', () => {
  drawPull();
  expect(() =>
    markChanges(document, [
      { key: 'github:x/y#1', fields: ['title'], labelsAdded: [] },
    ]),
  ).not.toThrow();
  expect(document.querySelector('[data-cue-row]')).toBeNull();
});

test('the marks carry the length and easing the stylesheet fades with', () => {
  const row = drawPull();
  markChanges(
    document,
    [{ key: KEY, fields: ['title'], labelsAdded: [] }],
    cues.play,
  );
  expect(row.style.getPropertyValue('--cue-ms')).toBe('2000ms');
  expect(row.style.getPropertyValue('--cue-ease')).not.toBe('');
});

test('a cued row has no axe violations while the cue shows', async () => {
  const row = drawPull([label('Bug'), label('P1')]);
  markChanges(document, [
    { key: KEY, fields: ['labels', 'ci'], labelsAdded: ['P1'] },
  ]);
  expect(row.hasAttribute('data-cue-row')).toBe(true);
  const results = await axe.run(row.parentElement as HTMLElement, {
    runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'],
    rules: { 'color-contrast': { enabled: false } },
  });
  expect(results.violations).toEqual([]);
});
