/// <reference types="bun" />
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { focusTitleSearchOnSlash } from './title-search-shortcut';

// "/" focuses the title search, as on GitHub. Bun has no DOM, so the three
// element classes the handler tests against are stand-ins for this file.
class FakeElement {
  isContentEditable = false;
}
class FakeInput extends FakeElement {}
class FakeTextArea extends FakeElement {}
class FakeSelect extends FakeElement {}

const names = [
  ['HTMLElement', FakeElement],
  ['HTMLInputElement', FakeInput],
  ['HTMLTextAreaElement', FakeTextArea],
  ['HTMLSelectElement', FakeSelect],
] as const;
const saved = new Map<string, unknown>();
beforeAll(() => {
  for (const [name, fake] of names) {
    saved.set(name, (globalThis as Record<string, unknown>)[name]);
    (globalThis as Record<string, unknown>)[name] = fake;
  }
});
afterAll(() => {
  for (const [name] of names)
    (globalThis as Record<string, unknown>)[name] = saved.get(name);
});

type Listener = (e: KeyboardEvent) => void;

function setup(boxShown = true) {
  const listeners = new Set<Listener>();
  const doc = {
    addEventListener: (_type: 'keydown', l: Listener) => listeners.add(l),
    removeEventListener: (_type: 'keydown', l: Listener) => listeners.delete(l),
  };
  let focused = 0;
  const box = {
    focus: () => focused++,
    getClientRects: () => (boxShown ? [{}] : []),
  };
  function press(
    init: Partial<Omit<KeyboardEvent, 'target'>> & { target?: unknown },
  ) {
    let prevented = 0;
    const e = {
      key: '/',
      ctrlKey: false,
      metaKey: false,
      altKey: false,
      shiftKey: false,
      target: new FakeElement(),
      preventDefault: () => prevented++,
      ...init,
    } as unknown as KeyboardEvent;
    for (const l of [...listeners]) l(e);
    return prevented;
  }
  return {
    doc,
    box,
    listeners,
    press,
    focused: () => focused,
  };
}

describe('focusTitleSearchOnSlash', () => {
  test('focuses the box and keeps the slash out of the page', () => {
    const t = setup();
    focusTitleSearchOnSlash(t.doc, t.box);
    expect(t.press({})).toBe(1);
    expect(t.focused()).toBe(1);
  });

  test('ignores any other key', () => {
    const t = setup();
    focusTitleSearchOnSlash(t.doc, t.box);
    expect(t.press({ key: 'a' })).toBe(0);
    expect(t.focused()).toBe(0);
  });

  for (const mod of ['ctrlKey', 'metaKey', 'altKey', 'shiftKey'] as const) {
    test(`leaves ${mod}+/ to the browser`, () => {
      const t = setup();
      focusTitleSearchOnSlash(t.doc, t.box);
      expect(t.press({ [mod]: true })).toBe(0);
      expect(t.focused()).toBe(0);
    });
  }

  const typing: [string, () => unknown][] = [
    ['an input', () => new FakeInput()],
    ['a textarea', () => new FakeTextArea()],
    ['a select', () => new FakeSelect()],
    [
      'a contenteditable element',
      () => Object.assign(new FakeElement(), { isContentEditable: true }),
    ],
  ];
  for (const [name, target] of typing) {
    test(`types a slash into ${name}`, () => {
      const t = setup();
      focusTitleSearchOnSlash(t.doc, t.box);
      expect(t.press({ target: target() })).toBe(0);
      expect(t.focused()).toBe(0);
    });
  }

  test('leaves the key to the page when the box is hidden (#3823)', () => {
    const t = setup(false);
    focusTitleSearchOnSlash(t.doc, t.box);
    expect(t.press({})).toBe(0);
    expect(t.focused()).toBe(0);
  });

  test('does nothing where the page has no title box', () => {
    const t = setup();
    focusTitleSearchOnSlash(t.doc, null);
    expect(t.press({})).toBe(0);
  });

  test('the returned function takes the listener off the document', () => {
    const t = setup();
    const stop = focusTitleSearchOnSlash(t.doc, t.box);
    expect(t.listeners.size).toBe(1);
    stop();
    expect(t.listeners.size).toBe(0);
    expect(t.press({})).toBe(0);
  });
});
