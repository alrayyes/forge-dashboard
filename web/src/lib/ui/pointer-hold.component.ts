import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { createPointerHold } from './pointer-hold.js';

let hold: ReturnType<typeof createPointerHold>;
let list: HTMLElement;
let toasts: HTMLElement;
const settle = vi.fn();

function add<K extends keyof HTMLElementTagNameMap>(tag: K) {
  const el = document.createElement(tag);
  document.body.appendChild(el);
  return el;
}

function pointer(
  target: EventTarget,
  type: string,
  pointerType = 'mouse',
  relatedTarget: EventTarget | null = null,
) {
  target.dispatchEvent(new PointerEvent(type, { pointerType, relatedTarget }));
}

beforeEach(() => {
  vi.useFakeTimers();
  settle.mockClear();
  list = add('div');
  toasts = add('div');
  hold = createPointerHold({ lists: [list, null], toasts, settle });
});

afterEach(() => {
  hold.stop();
  vi.useRealTimers();
  document.body.replaceChildren();
});

test('a mouse over a list holds it until it leaves', () => {
  pointer(list, 'pointerenter');
  expect(hold.restsOnList()).toBe(true);

  pointer(list, 'pointerleave');

  expect(hold.restsOnList()).toBe(false);
  expect(settle).toHaveBeenCalledOnce();
});

test('a toast opening under the pointer keeps the hold until the pointer leaves it', () => {
  pointer(list, 'pointermove');
  pointer(list, 'pointerleave', 'mouse', toasts);
  expect(hold.restsOnList()).toBe(true);

  pointer(toasts, 'pointerleave', 'mouse', list);
  expect(hold.restsOnList()).toBe(true);

  pointer(toasts, 'pointerleave');
  expect(hold.restsOnList()).toBe(false);
});

test('a touch holds the list for a second, then settles', () => {
  pointer(document, 'pointerdown', 'touch');
  expect(hold.restsOnList()).toBe(true);

  vi.advanceTimersByTime(1020);

  expect(hold.restsOnList()).toBe(false);
  expect(settle).toHaveBeenCalledOnce();
});

test("the page's own scroll is not a touch, another scroll is", () => {
  pointer(document, 'pointerup', 'touch');
  vi.advanceTimersByTime(1020);

  hold.scrolledTo(window.scrollY);
  window.dispatchEvent(new Event('scroll'));
  expect(hold.restsOnList()).toBe(false);

  hold.scrolledTo(window.scrollY + 1);
  window.dispatchEvent(new Event('scroll'));
  expect(hold.restsOnList()).toBe(true);
});

test('a modal covers the list, and closing it ends the hold', () => {
  pointer(list, 'pointerenter');
  const dialog = add('dialog');
  dialog.showModal();
  expect(hold.restsOnList()).toBe(false);

  dialog.removeAttribute('open');
  dialog.dispatchEvent(new Event('close'));
  vi.advanceTimersByTime(0);

  expect(hold.restsOnList()).toBe(false);
  expect(settle).toHaveBeenCalledOnce();
});

test('leaving the window ends the hold', () => {
  pointer(list, 'pointerenter');

  window.dispatchEvent(new Event('blur'));

  expect(hold.restsOnList()).toBe(false);
});

test('a stopped hold hears nothing and leaves no timer behind', () => {
  pointer(document, 'pointerdown', 'touch');

  hold.stop();
  pointer(list, 'pointerenter');
  vi.advanceTimersByTime(2000);

  expect(settle).not.toHaveBeenCalled();
  expect(hold.restsOnList()).toBe(false);
});
