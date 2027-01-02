import { flushSync, mount, unmount } from 'svelte';
import { afterEach, expect, test, vi } from 'vitest';
import { forgeLabelOf } from '#lib/data/forges.js';
import RerunAllDialog from './RerunAllDialog.svelte';

// The Rerun failed checks confirm and its three faces: checking, the sorted
// rows and what a run could not queue. Asking the server, sorting the rows and
// the run are the page's.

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
  const part = mount(RerunAllDialog, { target: el });
  mounted.push(part);
  flushSync();
  let closes = 0;
  let confirms = 0;
  const find = (selector: string) => el.querySelector(selector) as HTMLElement;
  return {
    closes: () => closes,
    confirms: () => confirms,
    isOpen: () => part.isOpen(),
    checking: () => part.showChecking(() => closes++),
    progress: (text: string) => part.progress(text),
    plan: (eligible: number[], leftOut: [number, string][] = []) =>
      part.showPlan(
        {
          eligible: eligible.map(row),
          leftOut: leftOut.map(([n, reason]) => ({ item: row(n), reason })),
        },
        () => confirms++,
      ),
    result: (title: string, refused: string[]) =>
      part.showResult(title, refused, () => closes++),
    dialog: el.querySelector('dialog') as HTMLDialogElement,
    find,
    shown: () =>
      ['intro', 'checking', 'plan', 'result'].filter(
        (name) => !find(`#rerun-all-${name}`).hidden,
      ),
    lines: (id: string) =>
      [...el.querySelectorAll(`#${id} > li`)].map((li) => li.textContent),
  };
}

afterEach(() => {
  for (const part of mounted.splice(0)) void unmount(part);
  document.body.replaceChildren();
});

test('opens on the check, with no Rerun yet and Cancel focused', () => {
  const view = draw();
  expect(view.isOpen()).toBe(false);

  view.checking();
  view.progress('Checking 1 of 2.');

  expect(view.isOpen()).toBe(true);
  expect(view.dialog.matches(':modal')).toBe(true);
  expect(view.shown()).toEqual(['intro', 'checking']);
  expect(view.find('#rerun-all-title').textContent).toBe(
    'Checking pull requests',
  );
  expect(view.find('#rerun-all-checking').textContent).toBe('Checking 1 of 2.');
  expect(view.find('#rerun-all-confirm').hidden).toBe(true);
  expect(document.activeElement).toBe(view.find('#rerun-all-cancel'));
});

test('shows the sorted rows', () => {
  const view = draw();
  view.checking();

  view.plan([1], [[2, 'A rerun is already queued.']]);

  expect(view.shown()).toEqual(['intro', 'plan']);
  expect(view.find('#rerun-all-title').textContent).toBe(
    'Rerun 1 pull request?',
  );
  expect(view.find('#rerun-all-confirm').textContent).toBe(
    'Rerun 1 pull request',
  );
  expect(view.find('#rerun-all-confirm').hidden).toBe(false);
  expect(view.find('#rerun-all-will-title').textContent).toBe('Will rerun (1)');
  expect(view.lines('rerun-all-list')).toEqual([
    `${LABEL} acme/app #1 · Change 1`,
  ]);
  expect(view.find('#rerun-all-left-out-title').textContent).toBe(
    "Can't rerun (1)",
  );
  expect(view.lines('rerun-all-left-out-list')).toEqual([
    `${LABEL} acme/app #2 · Change 2A rerun is already queued.`,
  ]);
});

test('a list that scrolls is a named tab stop', () => {
  const view = draw();
  view.checking();

  view.plan(Array.from({ length: 80 }, (_, i) => i + 1));

  const list = view.find('#rerun-all-list');
  expect(list.getAttribute('tabindex')).toBe('0');
  expect(list.getAttribute('aria-label')).toBe('Pull requests to rerun (80)');
});

test('with nothing to rerun it says so and offers only Close', () => {
  const view = draw();
  view.checking();

  view.plan([], [[2, 'Locked.']]);

  expect(view.find('#rerun-all-title').textContent).toBe('Nothing to rerun');
  expect(view.find('#rerun-all-cancel').textContent).toBe('Close');
  expect(view.find('#rerun-all-confirm').hidden).toBe(true);
  expect(view.find('#rerun-all-will-title').hidden).toBe(true);
  expect(view.find('#rerun-all-list').hidden).toBe(true);
});

test('Rerun closes and answers once', async () => {
  const view = draw();
  view.checking();
  view.plan([1]);

  view.find('#rerun-all-confirm').click();

  expect(view.dialog.open).toBe(false);
  expect(view.confirms()).toBe(1);
  await vi.waitFor(() => expect(view.closes()).toBe(1));
});

test('Cancel asks for nothing and says it closed, each time', async () => {
  const view = draw();

  for (const times of [1, 2]) {
    view.checking();
    view.find('#rerun-all-cancel').click();
    await vi.waitFor(() => expect(view.closes()).toBe(times));
  }

  expect(view.confirms()).toBe(0);
});

test('opens again on what a run could not queue', () => {
  const view = draw();

  view.result('Rerun queued for 1 of 2. 1 refused.', ['acme/app #2: no']);

  expect(view.isOpen()).toBe(true);
  expect(view.shown()).toEqual(['result']);
  expect(view.find('#rerun-all-title').textContent).toBe(
    'Rerun queued for 1 of 2. 1 refused.',
  );
  expect(view.lines('rerun-all-result')).toEqual(['acme/app #2: no']);
  expect(view.find('#rerun-all-cancel').textContent).toBe('Close');
  expect(view.find('#rerun-all-confirm').hidden).toBe(true);
});
