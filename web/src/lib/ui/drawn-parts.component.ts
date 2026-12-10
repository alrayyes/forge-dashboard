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

// A label chip wears the forge's colour; the attribute chips beside it (Draft,
// Bot, Auto-merge) are quiet outlines and never get a colour style.
test('only a label chip carries a colour style', async () => {
  const host = document.createElement('div');
  document.body.append(host);
  parts.drawChips(host, [
    { name: 'draft', label: 'Draft' },
    { name: 'bot', label: 'Bot' },
    {
      name: 'label',
      label: 'bug',
      style: 'background-color: rgb(215, 58, 74);',
    },
  ]);
  await tick();

  const styled = [...host.querySelectorAll('.attr-chip')].map((chip) => ({
    name: chip.className,
    style: chip.getAttribute('style'),
  }));
  expect(styled).toEqual([
    { name: 'attr-chip draft', style: null },
    { name: 'attr-chip bot', style: null },
    { name: 'attr-chip label', style: 'background-color: rgb(215, 58, 74);' },
  ]);
});
