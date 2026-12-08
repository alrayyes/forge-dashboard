import { flushSync } from 'svelte';
import { focusFallback } from '#lib/address-focus.js';

// The page's own code reads and measures straight after it says something, so
// what Svelte has waiting is drawn now. A fault in that is reported, and does
// not stop the page (#5265).
export function drawNow() {
  try {
    flushSync();
  } catch (error) {
    reportError(error);
  }
}

// No optional (`?`) parameters here on purpose: Svelte's own
// Rolldown-based build parser (distinct from svelte-check's full TS
// language service, which accepts either form) rejects a plain
// function's optional parameters inside a `<script>` block — plain
// defaults instead, every call site already only ever omits a
// trailing argument rather than passing an explicit empty string.
export function el(
  tag: string,
  className: string = '',
  text: string = '',
): HTMLElement {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (text) e.textContent = text;
  return e;
}

// A generic `el<K extends keyof HTMLElementTagNameMap>` overload reads
// better than this cast at every button call site, but trips the
// Svelte compiler's own script parser (distinct from svelte-check's
// full TS language service, which accepts it fine) on `<script>`
// blocks that aren't already a generic component's own
// `<script generics="...">` — a real, narrower gap than TypeScript's
// own generic function syntax itself.
export function buttonEl(
  className: string = '',
  text: string = '',
): HTMLButtonElement {
  return el('button', className, text) as HTMLButtonElement;
}

// A pending action's button stays focusable: a native `disabled`
// drops focus, so a keyboard or screen reader user loses their place
// (#690). aria-disabled keeps it, and clicks are ignored in the
// handler instead.
export function markPending(button: HTMLButtonElement, pending: boolean) {
  if (pending) button.setAttribute('aria-disabled', 'true');
  else button.removeAttribute('aria-disabled');
}

export function isPending(button: HTMLButtonElement): boolean {
  return button.getAttribute('aria-disabled') === 'true';
}

// The first of a candidate list that is drawn and enabled (#3844): the
// title box hides over one row (#3823), and a disabled select takes no
// focus (#3886).
export function drawnFallback(candidates: readonly string[]) {
  return focusFallback(candidates, (id) => {
    const el = document.getElementById(id);
    return (
      (el?.getClientRects().length ?? 0) > 0 &&
      !(el as HTMLButtonElement).disabled
    );
  });
}

export function onPhone(): boolean {
  return window.matchMedia('(width <= 760px)').matches;
}

export function modalDialogOpen(): boolean {
  return document.querySelector('dialog[open]') !== null;
}
