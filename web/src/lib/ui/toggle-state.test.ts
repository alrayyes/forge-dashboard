import { expect, test } from 'bun:test';
import { isOn, setOn } from './toggle-state.js';

const button = (pressed?: string) => {
  const attrs = new Map<string, string>();
  if (pressed !== undefined) attrs.set('aria-pressed', pressed);
  return {
    getAttribute: (n: string) => attrs.get(n) ?? null,
    setAttribute: (n: string, v: string) => void attrs.set(n, v),
  } as unknown as Element;
};

test('reads aria-pressed, and a missing control is off', () => {
  expect(isOn(button('true'))).toBe(true);
  expect(isOn(button('false'))).toBe(false);
  expect(isOn(button())).toBe(false);
  expect(isOn(null)).toBe(false);
});

test('writes it as the strings the attribute takes', () => {
  const el = button('false');
  setOn(el, true);
  expect(el.getAttribute('aria-pressed')).toBe('true');
  setOn(el, false);
  expect(el.getAttribute('aria-pressed')).toBe('false');
  expect(() => setOn(null, true)).not.toThrow();
});
