import { tick } from 'svelte';
import { afterEach, expect, test } from 'vitest';
import { createTitleHover } from '#lib/title-hover.js';
import { type AutoMergeOffer, createRowCells } from './index.js';
import { type Part, pullRow as row } from './pull-row-fixture.js';

// A row's Enable auto-merge and its Cancel are one control in one place, drawn
// by the row from what the board offers: the one takes the other's slot, and
// the focus with it. A kept row keeps its button.

const cells = createRowCells({
  ago: (iso) => iso,
  titleHover: createTitleHover(),
  prefetch: { enter: () => {}, leave: () => {} },
});

const wide = { oneLine: false, phone: false };

/** An offer to turn auto-merge on, that counts its presses. */
function enable(enabling = false) {
  const pressed: HTMLButtonElement[] = [];
  return {
    kind: 'enable' as const,
    enabling,
    pressed,
    press: (button: HTMLButtonElement) => void pressed.push(button),
  };
}

/** An offer to turn it off, that counts its presses. */
function cancel(
  over: Partial<Extract<AutoMergeOffer, { kind: 'cancel' }>> = {},
) {
  const pressed = { count: 0 };
  return {
    kind: 'cancel' as const,
    label: 'Cancel auto-merge',
    pressed,
    press: () => void pressed.count++,
    ...over,
  };
}

function built(name: string) {
  const node = document.createElement('span');
  node.className = name;
  return node;
}

function setup() {
  const el = document.createElement('div');
  document.body.appendChild(el);
  const list = cells.pullList<never>(el);
  const draw = (...parts: Part[]) => list.draw(parts, wide);
  const find = (selector: string, n = 1) =>
    el.querySelector<HTMLElement>(
      `.row[data-pr-key$="#${n}"] ${selector}`,
    ) as HTMLElement;
  const button = (n = 1) => find('.status-cell button.row-action', n);
  return { draw, find, button: button as (n?: number) => HTMLButtonElement };
}

afterEach(() => {
  cells.destroy();
  document.body.replaceChildren();
});

test('Enable auto-merge is a secondary button in the action bar, ahead of what the board builds', () => {
  const { draw, find, button } = setup();

  draw(row(1, { autoMerge: enable(), built: { actions: [built('rebase')] } }));

  expect([...find('.row-action-bar').children].map((c) => c.className)).toEqual(
    ['row-action row-action-secondary row-action-enable', 'rebase'],
  );
  expect(button().textContent).toBe('Enable auto-merge');
  expect(button().getAttribute('aria-label')).toBe('Enable auto-merge');
  expect(button().type).toBe('button');
  expect(button().dataset.focusSlot).toBe('cancel-auto-merge');
});

test('Cancel says Cancel on the row and Cancel auto-merge to a screen reader', () => {
  const { draw, button } = setup();

  draw(row(1, { autoMerge: cancel() }));

  expect(button().className).toBe('row-action row-action-secondary');
  expect(button().textContent).toBe('Cancel');
  expect(button().getAttribute('aria-label')).toBe('Cancel auto-merge');
  expect(button().title).toBe('');
  expect(button().dataset.focusSlot).toBe('cancel-auto-merge');
});

test('Cancel carries the board’s label and tip where the forge holds the merge', () => {
  const { draw, button } = setup();

  draw(
    row(1, {
      autoMerge: cancel({ label: 'Cancel on Forgejo', title: 'Removes it' }),
    }),
  );

  expect(button().getAttribute('aria-label')).toBe('Cancel on Forgejo');
  expect(button().title).toBe('Removes it');
});

test('makes the action bar by itself', () => {
  const { draw, find, button } = setup();

  draw(row(1, { autoMerge: cancel() }));

  expect(find('.row-action-bar').firstElementChild).toBe(button());
});

test('a pressed Enable says Enabling and is sent once until the row is drawn again', async () => {
  const { draw, button } = setup();
  const said = enable();
  draw(row(1, { autoMerge: said }));
  button().focus();

  button().click();
  await tick();
  button().click();

  expect(said.pressed).toEqual([button()]);
  expect(button().textContent).toBe('Enabling…');
  expect(button().getAttribute('aria-label')).toBe('Enabling auto-merge');
  expect(button().getAttribute('aria-disabled')).toBe('true');
  expect(button().disabled).toBe(false);
  expect(document.activeElement).toBe(button());

  draw(row(1, { autoMerge: enable() }));

  expect(button().textContent).toBe('Enable auto-merge');
  expect(button().getAttribute('aria-disabled')).toBeNull();
});

test('an Enable the board says is under way is drawn so, and ignores a press', () => {
  const { draw, button } = setup();
  const said = enable(true);

  draw(row(1, { autoMerge: said }));
  button().click();

  expect(button().textContent).toBe('Enabling…');
  expect(button().getAttribute('aria-disabled')).toBe('true');
  expect(said.pressed).toEqual([]);
});

test('a pressed Cancel is sent once until the row is drawn again', async () => {
  const { draw, button } = setup();
  const said = cancel();
  draw(row(1, { autoMerge: said }));

  button().click();
  await tick();
  button().click();

  expect(said.pressed.count).toBe(1);
});

test('is the same button after a redraw, with its focus, and presses go to the new offer', () => {
  const { draw, button } = setup();
  draw(row(1, { autoMerge: cancel() }), row(2));
  const held = button();
  held.focus();
  const next = cancel();

  draw(row(2), row(1, { autoMerge: next }));

  expect(button()).toBe(held);
  expect(document.activeElement).toBe(held);
  held.click();
  expect(next.pressed.count).toBe(1);
});

test('keeps its focus slot when a draw takes back the slots it lent', () => {
  const { draw, button } = setup();
  draw(row(1, { autoMerge: enable() }));

  draw(row(1, { autoMerge: enable() }));

  expect(button().dataset.focusSlot).toBe('cancel-auto-merge');
});

test('goes, and its bar with it, when nothing is offered', () => {
  const { draw, find, button } = setup();
  draw(row(1, { autoMerge: cancel() }));

  draw(row(1));

  expect(button()).toBeNull();
  expect(find('.row-action-bar')).toBeNull();
});
