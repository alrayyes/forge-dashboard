import { afterEach, expect, test, vi } from 'vitest';
import { focusBoardAfterClose } from './focus-board-after-close';

// Where focus goes when the details dialog closes and its row is gone (#6994).

afterEach(() => {
  vi.useRealTimers();
  document.body.replaceChildren();
});

function page(rows: boolean) {
  document.body.innerHTML =
    '<button id="elsewhere">x</button>' +
    '<div id="pr-rows">' +
    (rows
      ? '<button id="menu">m</button><button class="title" id="first">a</button>'
      : '') +
    '</div><dialog id="d"><button id="inner">i</button></dialog>';
  vi.useFakeTimers();
}

test('waits a tick, then puts lost focus on the first row', () => {
  page(true);
  (document.activeElement as HTMLElement).blur();
  focusBoardAfterClose();
  expect(document.activeElement).toBe(document.body);
  vi.advanceTimersByTime(1);
  expect(document.activeElement?.id).toBe('first');
});

test('puts lost focus on the list when no row is left', () => {
  page(false);
  focusBoardAfterClose();
  vi.advanceTimersByTime(1);
  const list = document.getElementById('pr-rows');
  expect(document.activeElement).toBe(list);
  expect(list?.tabIndex).toBe(-1);
});

test('counts focus still on the closed dialog as lost', () => {
  page(true);
  const dialog = document.getElementById('d') as HTMLDialogElement;
  dialog.show();
  document.getElementById('inner')?.focus();
  dialog.close();
  // The closed dialog still holds focus until the browser drops it: say so for
  // as long as the timer runs.
  Object.defineProperty(document, 'activeElement', {
    configurable: true,
    get: () => document.getElementById('inner'),
  });
  try {
    const first = document.getElementById('first') as HTMLElement;
    const focused = vi.spyOn(first, 'focus');
    focusBoardAfterClose();
    vi.advanceTimersByTime(1);
    expect(focused).toHaveBeenCalledTimes(1);
  } finally {
    delete (document as { activeElement?: unknown }).activeElement;
  }
});

test('leaves focus alone when it is somewhere on the page', () => {
  page(true);
  document.getElementById('elsewhere')?.focus();
  focusBoardAfterClose();
  vi.advanceTimersByTime(1);
  expect(document.activeElement?.id).toBe('elsewhere');
});
