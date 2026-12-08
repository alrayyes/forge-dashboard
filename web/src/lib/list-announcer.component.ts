import { afterEach, expect, test, vi } from 'vitest';
import {
  createListAnnouncer,
  createUnlockWatch,
  keepCancelFocus,
} from './list-announcer.js';

afterEach(() => {
  vi.useRealTimers();
  document.body.replaceChildren();
});

function region() {
  return document.body.appendChild(document.createElement('div'));
}

test('a message is said and cleared ten seconds later', () => {
  vi.useFakeTimers();
  const status = region();
  createListAnnouncer(status).say('Hello');
  expect(status.textContent).toBe('Hello');
  vi.advanceTimersByTime(10_000);
  expect(status.textContent).toBe('');
});

test('a list change names what was added and removed', () => {
  const status = region();
  createListAnnouncer(status).listUpdated({ added: 2, removed: 1, moved: 3 });
  expect(status.textContent).toBe('List updated: 2 added, 1 removed');
});

test('rows that only moved read as reordered, and no change says nothing', () => {
  const status = region();
  const announcer = createListAnnouncer(status);
  announcer.listUpdated({ added: 0, removed: 0, moved: 0 });
  expect(status.textContent).toBe('');
  announcer.listUpdated({ added: 0, removed: 0, moved: 1 });
  expect(status.textContent).toBe('List updated: reordered');
});

function list(inner: string) {
  const container = document.body.appendChild(document.createElement('div'));
  container.innerHTML = `<div class="row" data-pr-key="k"><button class="title">Title</button>${inner}</div>`;
  return container;
}

const MERGE = '<button id="merge-arm-k">Merge</button>';

function watching(waiting: Set<string>) {
  const said: string[] = [];
  const watch = createUnlockWatch({
    unarmedWaits: (keys) => new Set([...keys].filter((k) => waiting.has(k))),
    say: (text) => said.push(text),
  });
  return { watch, said };
}

test('the focused row that waited on CI hears Merge is available', () => {
  const waiting = new Set(['k']);
  const { watch, said } = watching(waiting);
  const container = list('');
  watch.drawn(container);
  container.querySelector<HTMLElement>('.title')?.focus();
  const held = watch.before(container);
  waiting.clear();
  container.querySelector('.row')?.insertAdjacentHTML('beforeend', MERGE);
  watch.after(container, held);
  expect(said).toEqual(['Merge is available.']);
});

test('a row that still waits on CI says nothing', () => {
  const { watch, said } = watching(new Set(['k']));
  const container = list(MERGE);
  watch.drawn(container);
  container.querySelector<HTMLElement>('.title')?.focus();
  watch.after(container, watch.before(container));
  expect(said).toEqual([]);
});

test('a row that stopped waiting but offers no Merge says nothing', () => {
  const waiting = new Set(['k']);
  const { watch, said } = watching(waiting);
  const container = list('');
  watch.drawn(container);
  container.querySelector<HTMLElement>('.title')?.focus();
  const held = watch.before(container);
  waiting.clear();
  watch.after(container, held);
  expect(said).toEqual([]);
});

test('a row with a wait chip is watched, and a stopped one is not', () => {
  const { watch } = watching(new Set());
  const container = list('<span class="wait-chip"></span>');
  container.querySelector<HTMLElement>('.title')?.focus();
  expect(watch.before(container)).toBe('k');
  container.querySelector('.wait-chip')?.setAttribute('data-state', 'stopped');
  expect(watch.before(container)).toBeNull();
});

test('a row nobody is on is not watched', () => {
  const { watch } = watching(new Set(['k']));
  const container = list('');
  watch.drawn(container);
  expect(watch.before(container)).toBeNull();
});

// Asking about a row starts its status-unknown clock, so a row that isn't
// drawn is never asked about.
test('only the drawn rows are asked about, all at once', () => {
  const asked: string[][] = [];
  const watch = createUnlockWatch({
    unarmedWaits: (keys) => {
      asked.push([...keys]);
      return new Set();
    },
    say: () => {},
  });
  watch.drawn(list(''));
  expect(asked).toEqual([['k']]);
});

function cancelRow() {
  const rows = list('<button data-focus-slot="cancel-auto-merge">A</button>');
  rows.id = 'pr-rows';
  const chip = document.body.appendChild(document.createElement('button'));
  chip.dataset.focusSlot = 'cancel-auto-merge';
  return { chip, toggle: rows.querySelector('[data-focus-slot]') };
}

test('focus on a stand-in that goes returns to the row toggle', () => {
  const { chip, toggle } = cancelRow();
  chip.focus();
  keepCancelFocus('k', () => chip.remove());
  expect(document.activeElement).toBe(toggle);
});

test('focus elsewhere is left alone', () => {
  const { chip } = cancelRow();
  keepCancelFocus('k', () => chip.remove());
  expect(document.activeElement).toBe(document.body);
});

test('a draw that moves focus somewhere else keeps it there', () => {
  const { chip } = cancelRow();
  const other = document.body.appendChild(document.createElement('button'));
  chip.focus();
  keepCancelFocus('k', () => {
    chip.remove();
    other.focus();
  });
  expect(document.activeElement).toBe(other);
});
