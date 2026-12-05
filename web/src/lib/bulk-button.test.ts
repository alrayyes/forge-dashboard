/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import { drawBulkButton } from './bulk-button';

// The header's bulk button: its block shows or hides, its label follows the
// run, and it stays focusable while pending. Bun has no DOM, so the button and
// its block are stand-ins.

function setup(options: { hidden?: boolean; focusInside?: boolean } = {}) {
  const attrs = new Map<string, string>();
  const block = {
    hidden: options.hidden ?? false,
    contains: () => options.focusInside ?? false,
  };
  const button = {
    textContent: '',
    parentElement: block,
    setAttribute: (k: string, v: string) => attrs.set(k, v),
    removeAttribute: (k: string) => attrs.delete(k),
    toggleAttribute: (k: string, on: boolean) =>
      on ? attrs.set(k, '') : attrs.delete(k),
  };
  let focused = 0;
  const doc = { activeElement: {} } as unknown as Document;
  const draw = (state: {
    show: boolean;
    label: string;
    pending: boolean;
    busy: boolean;
  }) =>
    drawBulkButton(button as unknown as HTMLButtonElement, state, {
      doc,
      focusFilterBar: () => {
        focused++;
      },
    });
  return { attrs, block, button, draw, focused: () => focused };
}

describe('drawBulkButton', () => {
  test('sets the label and shows the block', () => {
    const t = setup({ hidden: true });
    t.draw({ show: true, label: 'Update 3', pending: false, busy: false });
    expect(t.button.textContent).toBe('Update 3');
    expect(t.block.hidden).toBe(false);
  });

  test('marks pending with aria-disabled and busy with data-busy', () => {
    const t = setup();
    t.draw({ show: true, label: 'x', pending: true, busy: true });
    expect(t.attrs.get('aria-disabled')).toBe('true');
    expect(t.attrs.has('data-busy')).toBe(true);
    t.draw({ show: true, label: 'x', pending: false, busy: false });
    expect(t.attrs.has('aria-disabled')).toBe(false);
    expect(t.attrs.has('data-busy')).toBe(false);
  });

  test('moves focus out when it hides the block under focus', () => {
    const t = setup({ focusInside: true });
    t.draw({ show: false, label: 'x', pending: false, busy: false });
    expect(t.focused()).toBe(1);
    expect(t.block.hidden).toBe(true);
  });

  test('leaves focus alone when the block was already hidden or focus is elsewhere', () => {
    const hidden = setup({ hidden: true, focusInside: true });
    hidden.draw({ show: false, label: 'x', pending: false, busy: false });
    const elsewhere = setup({ focusInside: false });
    elsewhere.draw({ show: false, label: 'x', pending: false, busy: false });
    expect(hidden.focused()).toBe(0);
    expect(elsewhere.focused()).toBe(0);
  });

  test('keeps focus where it is while the block stays shown', () => {
    const t = setup({ focusInside: true });
    t.draw({ show: true, label: 'x', pending: false, busy: false });
    expect(t.focused()).toBe(0);
    expect(t.block.hidden).toBe(false);
  });

  test('follows busy with data-busy and pending with aria-disabled, separately', () => {
    const t = setup();
    t.draw({ show: true, label: 'x', pending: true, busy: false });
    expect(t.attrs.get('aria-disabled')).toBe('true');
    expect(t.attrs.has('data-busy')).toBe(false);
    t.draw({ show: true, label: 'x', pending: false, busy: true });
    expect(t.attrs.has('aria-disabled')).toBe(false);
    expect(t.attrs.has('data-busy')).toBe(true);
  });
});
