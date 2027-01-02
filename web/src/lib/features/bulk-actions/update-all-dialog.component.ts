import { flushSync, mount, unmount } from 'svelte';
import { afterEach, expect, test } from 'vitest';
import { forgeLabelOf } from '#lib/data/forges.js';
import UpdateAllDialog from './UpdateAllDialog.svelte';

// The Update all confirm: what it lists, what it hands back and what it leaves
// behind. Which rows are offered and what is done with the answer are the
// page's.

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

type Row = ReturnType<typeof row>;

function draw() {
  const el = document.body.appendChild(document.createElement('div'));
  const part = mount(UpdateAllDialog, { target: el });
  mounted.push(part);
  flushSync();
  const answers: { shown: Row[]; unticked: Row[] }[] = [];
  return {
    answers,
    open: (rows: Row[]) =>
      part.open(rows, (shown: Row[], unticked: Row[]) => {
        answers.push({ shown, unticked });
      }),
    dialog: el.querySelector('dialog') as HTMLDialogElement,
    find: <T extends Element = HTMLElement>(selector: string) =>
      el.querySelector(selector) as T,
    boxes: () => [
      ...el.querySelectorAll<HTMLInputElement>('input[type="checkbox"]'),
    ],
  };
}

afterEach(() => {
  for (const part of mounted.splice(0)) void unmount(part);
  document.body.replaceChildren();
});

test('starts closed and empty', () => {
  const { dialog, find } = draw();

  expect(dialog.open).toBe(false);
  expect(find('#update-all-title').textContent).toBe('Update pull requests?');
  expect(find('#update-all-list').children.length).toBe(0);
});

test('opens as a modal listing each row, all ticked', () => {
  const view = draw();

  view.open([row(1), row(2)]);

  expect(view.dialog.matches(':modal')).toBe(true);
  expect(view.find('#update-all-title').textContent).toBe(
    'Update 2 pull requests?',
  );
  const lines = [...view.find('#update-all-list').querySelectorAll('label')];
  expect(lines.map((li) => li.textContent)).toEqual([
    `${LABEL} acme/app #1 · Change 1`,
    `${LABEL} acme/app #2 · Change 2`,
  ]);
  expect(view.find('h3 .forge-badge .dot')).not.toBeNull();
  expect(view.boxes().map((box) => box.checked)).toEqual([true, true]);
});

test('each box is named by its row', () => {
  const view = draw();

  view.open([row(1)]);

  expect(view.boxes()[0].labels?.[0].textContent).toBe(
    `${LABEL} acme/app #1 · Change 1`,
  );
});

test('Update closes and hands back the rows and the unticked ones', () => {
  const view = draw();
  const rows = [row(1), row(2), row(3)];
  view.open(rows);
  view.boxes()[1].click();

  view.find('#update-all-confirm').click();

  expect(view.dialog.open).toBe(false);
  expect(view.answers).toHaveLength(1);
  expect(view.answers[0].shown[0]).toBe(rows[0]);
  expect(view.answers[0].shown).toEqual(rows);
  expect(view.answers[0].unticked).toEqual([rows[1]]);
});

test('a box ticked again is not left out', () => {
  const view = draw();
  view.open([row(1)]);
  view.boxes()[0].click();
  view.boxes()[0].click();

  view.find('#update-all-confirm').click();

  expect(view.answers[0].unticked).toEqual([]);
});

test('Cancel asks for nothing', () => {
  const view = draw();
  view.open([row(1)]);

  view.find('#update-all-cancel').click();

  expect(view.dialog.open).toBe(false);
  expect(view.answers).toEqual([]);
});

test('opening again ticks every box, the same row included', () => {
  const view = draw();
  const rows = [row(1)];
  view.open(rows);
  view.boxes()[0].click();
  view.find('#update-all-cancel').click();

  view.open(rows);

  expect(view.boxes().map((box) => box.checked)).toEqual([true]);
});

test('the title and button follow the ticks', () => {
  const view = draw();
  view.open([row(1), row(2)]);
  const said = () => [
    view.find('#update-all-title').textContent,
    view.find('#update-all-confirm').textContent?.trim(),
  ];
  expect(said()).toEqual(['Update 2 pull requests?', 'Update 2 pull requests']);

  view.boxes()[0].click();
  flushSync();

  expect(said()).toEqual(['Update 1 pull request?', 'Update 1 pull request']);
});

test('with nothing ticked the button is disabled and says why', () => {
  const view = draw();
  view.open([row(1)]);

  view.boxes()[0].click();
  flushSync();

  const confirm = view.find('#update-all-confirm');
  expect(confirm.getAttribute('aria-disabled')).toBe('true');
  const why = view.find(`#${confirm.getAttribute('aria-describedby')}`);
  expect(why.textContent?.trim()).toBe('Tick a pull request to update it.');
  confirm.click();
  expect(view.dialog.open).toBe(true);
  expect(view.answers).toEqual([]);
});

test('explains itself and focuses Cancel first', () => {
  const view = draw();

  view.open([row(1)]);

  expect(view.find('#update-all-intro').textContent?.trim()).toBe(
    'Brings each ticked branch up to date with its base branch.',
  );
  expect(view.find('#update-all-cancel').textContent?.trim()).toBe('Cancel');
  expect(document.activeElement).toBe(view.find('#update-all-cancel'));
});

test('groups the rows by repository', () => {
  const view = draw();

  view.open([row(1), { ...row(2), repo: 'acme/web' }, row(3)]);

  const groups = [...view.find('#update-all-list').children];
  expect(
    groups.map((g) => [
      g.querySelector('h3')?.textContent?.trim(),
      g.querySelectorAll('input').length,
    ]),
  ).toEqual([
    [`${LABEL} acme/app`, 2],
    [`${LABEL} acme/web`, 1],
  ]);
});
