import { tick } from 'svelte';
import { afterEach, expect, test } from 'vitest';
import { createHeaderParts } from './drawn-parts.js';

// The details header is built by hand and adopted into the dialog a flush
// later. Building one must not blank the one on screen.
const parts = createHeaderParts();

afterEach(() => {
  parts.destroy();
  document.body.replaceChildren();
});

const merge = {
  status: 'conflicting',
  ci: 'success',
  conflict: {},
  earlier: '',
};

function build(label: string) {
  const node = document.createElement('div');
  parts.drawMerge(node, merge);
  parts.drawChips(node, [{ name: 'draft', label }]);
  return node;
}

const shown = (node: HTMLElement) => node.textContent?.trim() ?? '';

test('a header that is only built leaves the one on screen drawn', async () => {
  const first = build('first');
  document.body.append(first);
  await tick();

  const unused = build('unused');
  expect(shown(first)).toBe('Conflictingfirst');
  await tick();

  expect(shown(first)).toBe('Conflictingfirst');
  // Never adopted, so let go of.
  expect(shown(unused)).toBe('');
});

test('a header that takes the place of another releases the old one', async () => {
  const first = build('first');
  document.body.append(first);
  await tick();

  const next = build('next');
  first.replaceWith(next);
  await tick();

  expect(shown(first)).toBe('');
  expect(shown(next)).toBe('Conflictingnext');
});

test('drawing a strip again replaces its chips', () => {
  const list = document.createElement('ul');
  document.body.append(list);
  parts.drawStripChips(list, [
    { text: '2 out of date', tone: 'warn', glyph: 'behind' },
    { text: '0 failing' },
  ]);
  expect(
    [...list.children].map((li) => [li.className, li.textContent]),
  ).toEqual([
    ['strip-chip warn', '2 out of date'],
    ['strip-chip', '0 failing'],
  ]);
  expect(list.querySelectorAll('li > svg.attr-icon')).toHaveLength(1);

  parts.drawStripChips(list, [{ text: '1 failing', tone: 'bad' }]);

  expect([...list.children].map((li) => li.textContent)).toEqual(['1 failing']);
});
