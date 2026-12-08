import { tick } from 'svelte';
import { afterEach, expect, test } from 'vitest';
import { createTitleHover } from '#lib/title-hover.js';
import { type AutoMergeOffer, createRowCells } from './index.js';
import { type Part, pullRow as row } from './pull-row-fixture.js';

// A row's auto-merge is one toggle in one place, drawn by the row from what the
// board offers. Its label never changes: pressed or not says whether it is on,
// with a check and a tint, so colour does not carry it alone. A kept row keeps
// its button, and the focus with it.

const cells = createRowCells({
  ago: (iso) => iso,
  titleHover: createTitleHover(),
  prefetch: { enter: () => {}, leave: () => {} },
});

const wide = { oneLine: false, phone: false };

/** An offer of the toggle, that counts its presses. */
function toggle(over: Partial<AutoMergeOffer> = {}) {
  const pressed: HTMLButtonElement[] = [];
  return {
    on: false,
    busy: false,
    pressed,
    press: (button: HTMLButtonElement) => void pressed.push(button),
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

test('is a secondary button in the action bar, ahead of what the board builds', () => {
  const { draw, find, button } = setup();

  draw(row(1, { autoMerge: toggle(), built: { actions: [built('rebase')] } }));

  expect([...find('.row-action-bar').children].map((c) => c.className)).toEqual(
    [
      'row-action row-action-secondary row-action-toggle row-action-enable',
      'rebase',
    ],
  );
  expect(button().type).toBe('button');
  expect(button().dataset.focusSlot).toBe('cancel-auto-merge');
});

/** The button's name: its text without the mark, which the name skips. */
function nameOf(button: HTMLElement) {
  const copy = button.cloneNode(true) as HTMLElement;
  for (const hidden of copy.querySelectorAll('[aria-hidden="true"]'))
    hidden.remove();
  return copy.textContent;
}

test('off: says Auto-merge and is not pressed, with an empty mark', () => {
  const { draw, button } = setup();

  draw(row(1, { autoMerge: toggle() }));

  expect(nameOf(button())).toBe('Auto-merge');
  expect(button().getAttribute('aria-pressed')).toBe('false');
  expect(button().querySelector('.row-action-mark')?.textContent).toBe('');
  expect(button().getAttribute('aria-label')).toBeNull();
});

test('on: says the same, is pressed and shows a check the screen reader skips', () => {
  const { draw, button } = setup();

  draw(row(1, { autoMerge: toggle({ on: true }) }));

  const mark = button().querySelector('.row-action-mark');
  expect(mark?.textContent).toBe('✓');
  expect(mark?.getAttribute('aria-hidden')).toBe('true');
  expect(nameOf(button())).toBe('Auto-merge');
  expect(button().getAttribute('aria-pressed')).toBe('true');
  // On or off, it takes the same room, so a row never changes height.
  expect(button().classList.contains('row-action-enable')).toBe(true);
});

test('the mark has its slot off, on and busy, so the width is the same', async () => {
  const { draw, button } = setup();
  const slots: (number | null)[] = [];
  const count = () =>
    slots.push(button().querySelectorAll('.row-action-mark').length);

  draw(row(1, { autoMerge: toggle() }));
  count();
  draw(row(1, { autoMerge: toggle({ on: true }) }));
  count();
  draw(row(1, { autoMerge: toggle({ busy: true }) }));
  count();

  expect(slots).toEqual([1, 1, 1]);
});

test('busy shows a spinner in the mark, the name stays and a screen reader skips it', () => {
  const { draw, button } = setup();

  draw(row(1, { autoMerge: toggle({ busy: true }) }));

  const mark = button().querySelector('.row-action-mark');
  expect(mark?.getAttribute('aria-hidden')).toBe('true');
  expect(mark?.querySelector('.row-action-spinner')).not.toBeNull();
  expect(button().dataset.busy).toBe('true');
  expect(button().getAttribute('aria-disabled')).toBe('true');
  expect(nameOf(button())).toBe('Auto-merge');
});

test('a spinner shows once pressed and goes when the row is drawn again', async () => {
  const { draw, button } = setup();
  draw(row(1, { autoMerge: toggle() }));
  expect(button().querySelector('.row-action-spinner')).toBeNull();

  button().click();
  await tick();
  expect(button().querySelector('.row-action-spinner')).not.toBeNull();

  draw(row(1, { autoMerge: toggle({ on: true }) }));
  expect(button().querySelector('.row-action-spinner')).toBeNull();
  expect(button().dataset.busy).toBeUndefined();
});

test('the label is the same on and off, and while a press is out', async () => {
  const { draw, button } = setup();
  const name = () => nameOf(button());

  draw(row(1, { autoMerge: toggle() }));
  const off = name();
  button().click();
  await tick();
  const pending = name();
  draw(row(1, { autoMerge: toggle({ on: true }) }));

  expect([off, pending, name()]).toEqual([
    'Auto-merge',
    'Auto-merge',
    'Auto-merge',
  ]);
});

test('carries the tip where the forge holds the merge', () => {
  const { draw, button } = setup();

  draw(row(1, { autoMerge: toggle({ on: true, title: 'Cancels it' }) }));

  expect(button().title).toBe('Cancels it');
});

test('makes the action bar by itself', () => {
  const { draw, find, button } = setup();

  draw(row(1, { autoMerge: toggle({ on: true }) }));

  expect(find('.row-action-bar').firstElementChild).toBe(button());
});

test('a press is sent once and says it is busy until the row is drawn again', async () => {
  const { draw, button } = setup();
  const said = toggle();
  draw(row(1, { autoMerge: said }));
  button().focus();

  button().click();
  await tick();
  button().click();

  expect(said.pressed).toEqual([button()]);
  expect(button().getAttribute('aria-disabled')).toBe('true');
  expect(button().getAttribute('aria-pressed')).toBe('false');
  expect(button().disabled).toBe(false);
  expect(document.activeElement).toBe(button());

  draw(row(1, { autoMerge: toggle({ on: true }) }));

  expect(button().getAttribute('aria-disabled')).toBeNull();
  expect(button().getAttribute('aria-pressed')).toBe('true');
});

test('one the board says is under way is drawn so, and ignores a press', () => {
  const { draw, button } = setup();
  const said = toggle({ busy: true });

  draw(row(1, { autoMerge: said }));
  button().click();

  expect(button().getAttribute('aria-disabled')).toBe('true');
  expect(said.pressed).toEqual([]);
});

test('is the same button after a redraw, with its focus, and presses go to the new offer', () => {
  const { draw, button } = setup();
  draw(row(1, { autoMerge: toggle({ on: true }) }), row(2));
  const held = button();
  held.focus();
  const next = toggle({ on: true });

  draw(row(2), row(1, { autoMerge: next }));

  expect(button()).toBe(held);
  expect(document.activeElement).toBe(held);
  held.click();
  expect(next.pressed).toEqual([held]);
});

test('keeps its focus slot when a draw takes back the slots it lent', () => {
  const { draw, button } = setup();
  draw(row(1, { autoMerge: toggle() }));

  draw(row(1, { autoMerge: toggle() }));

  expect(button().dataset.focusSlot).toBe('cancel-auto-merge');
});

test('goes, and its bar with it, when nothing is offered', () => {
  const { draw, find, button } = setup();
  draw(row(1, { autoMerge: toggle({ on: true }) }));

  draw(row(1));

  expect(button()).toBeNull();
  expect(find('.row-action-bar')).toBeNull();
});

const action = () => ({ kind: 'open' as const, press: () => {} });

test.each([
  ['an armed Update branch', { update: { ...action(), secondary: true } }],
  ['an unarmed Update branch', { update: action() }],
  ['a board-built control ahead', { built: { leading: [built('lead')] } }],
])('is first in the action bar, with %s', (_, over) => {
  const { draw, find } = setup();

  draw(row(1, { autoMerge: toggle(), ...(over as object) }));

  const bar = [...find('.row-action-bar').children];
  expect(bar).toHaveLength(2);
  expect(bar[0]?.classList).toContain('row-action-toggle');
});
