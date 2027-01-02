import { flushSync, mount, unmount } from 'svelte';
import { afterEach, expect, test } from 'vitest';
import { forgeLabelOf } from '#lib/data/forges.js';
import RebaseAllDialog from './RebaseAllDialog.svelte';

// The Rebase all confirm: what it lists and what it answers. Which rows are
// asked or left out, and the run itself, are the page's.

const mounted: ReturnType<typeof mount>[] = [];

const LABEL = forgeLabelOf('example');

function row(number: number) {
  return {
    forge: 'example',
    repo: 'acme/app',
    number,
    title: `Change ${number}`,
  };
}

function draw() {
  const el = document.body.appendChild(document.createElement('div'));
  const part = mount(RebaseAllDialog, { target: el });
  mounted.push(part);
  flushSync();
  let confirms = 0;
  return {
    confirms: () => confirms,
    open: (eligible: number[], leftOut: [number, string][] = []) =>
      part.open(
        {
          eligible: eligible.map((n) => ({ item: row(n) })),
          leftOut: leftOut.map(([n, reason]) => ({ item: row(n), reason })),
        },
        () => confirms++,
      ),
    dialog: el.querySelector('dialog') as HTMLDialogElement,
    find: (selector: string) => el.querySelector(selector) as HTMLElement,
    lines: (id: string) =>
      [...el.querySelectorAll(`#${id} > li`)].map((li) => li.textContent),
  };
}

afterEach(() => {
  for (const part of mounted.splice(0)) void unmount(part);
  document.body.replaceChildren();
});

test('opens as a modal listing each row, with Cancel focused', () => {
  const view = draw();

  view.open([1, 2]);

  expect(view.dialog.matches(':modal')).toBe(true);
  expect(view.find('#rebase-all-title').textContent).toBe(
    'Rebase 2 pull requests?',
  );
  expect(view.lines('rebase-all-list')).toEqual([
    `${LABEL} acme/app #1 · Change 1`,
    `${LABEL} acme/app #2 · Change 2`,
  ]);
  expect(view.find('#rebase-all-left-out').hidden).toBe(true);
  expect(document.activeElement).toBe(view.find('#rebase-all-cancel'));
});

test('lists the rows left out, each with its reason', () => {
  const view = draw();

  view.open([1], [[2, 'Already asked.']]);

  expect(view.find('#rebase-all-left-out').hidden).toBe(false);
  expect(view.find('#rebase-all-left-out-title').textContent).toBe(
    'Left out (1)',
  );
  expect(view.lines('rebase-all-left-out-list')).toEqual([
    `${LABEL} acme/app #2 · Change 2Already asked.`,
  ]);
  expect(view.find('.rebase-all-why').textContent).toBe('Already asked.');
});

test('a list that scrolls is a named tab stop', () => {
  const view = draw();

  view.open(Array.from({ length: 80 }, (_, i) => i + 1));

  const list = view.find('#rebase-all-list');
  expect(list.getAttribute('tabindex')).toBe('0');
  expect(list.getAttribute('aria-label')).toBe('Pull requests to rebase (80)');
});

test('Rebase closes and answers once', () => {
  const view = draw();
  view.open([1]);

  view.find('#rebase-all-confirm').click();

  expect(view.dialog.open).toBe(false);
  expect(view.confirms()).toBe(1);
});

test('Cancel asks for nothing', () => {
  const view = draw();
  view.open([1]);

  view.find('#rebase-all-cancel').click();

  expect(view.dialog.open).toBe(false);
  expect(view.confirms()).toBe(0);
});
