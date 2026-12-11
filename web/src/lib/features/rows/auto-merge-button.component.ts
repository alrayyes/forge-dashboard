import { tick } from 'svelte';
import { afterEach, expect, test } from 'vitest';
import { holdIfMerging, MERGE_UNDER_WAY } from '#lib/auto-merge-adapter.js';
import { createTitleHover } from '#lib/title-hover.js';
import { type AutoMergeOffer, createRowCells } from './index.js';
import { type Part, pullRow as row } from './pull-row-fixture.js';

// A row's auto-merge is one switch in one place, drawn by the row from what the
// board offers. Its label never changes: the thumb's side and the track's fill
// say whether it is on, so colour does not carry it alone. A kept row keeps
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

test('is a control of the action bar, ahead of what the board builds', () => {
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

test('off: a switch called Auto-merge that is not checked', () => {
  const { draw, button } = setup();

  draw(row(1, { autoMerge: toggle() }));

  expect(button().getAttribute('role')).toBe('switch');
  expect(button().getAttribute('aria-checked')).toBe('false');
  expect(button().getAttribute('aria-pressed')).toBeNull();
  expect(nameOf(button())).toBe('Auto-merge');
  expect(button().getAttribute('aria-label')).toBeNull();
});

test('on: says the same and is checked, with a track a screen reader skips', () => {
  const { draw, button } = setup();

  draw(row(1, { autoMerge: toggle({ on: true }) }));

  const track = button().querySelector('.row-action-switch');
  expect(track?.getAttribute('aria-hidden')).toBe('true');
  expect(track?.querySelector('.row-action-thumb')).not.toBeNull();
  expect(button().textContent).toBe('Auto-merge');
  expect(button().getAttribute('aria-checked')).toBe('true');
  // On or off, it takes the same room, so a row never changes height.
  expect(button().classList.contains('row-action-enable')).toBe(true);
});

test('the track follows the label, off, on and busy', () => {
  const { draw, button } = setup();
  const drawn: boolean[] = [];
  for (const over of [{}, { on: true }, { busy: true }]) {
    draw(row(1, { autoMerge: toggle(over) }));
    drawn.push(
      button().lastElementChild?.classList.contains('row-action-switch') ??
        false,
    );
  }

  expect(drawn).toEqual([true, true, true]);
});

test('busy shows a spinner for the thumb, the name stays and a screen reader skips it', () => {
  const { draw, button } = setup();

  draw(row(1, { autoMerge: toggle({ busy: true }) }));

  const track = button().querySelector('.row-action-switch');
  expect(track?.getAttribute('aria-hidden')).toBe('true');
  expect(track?.querySelector('.row-action-spinner')).not.toBeNull();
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

test('a stopped switch is described by the reason, its label unchanged', () => {
  const { draw, button } = setup();

  draw(row(1, { autoMerge: toggle({ on: true, describedby: 'stopped-why' }) }));

  expect(button().getAttribute('aria-describedby')).toBe('stopped-why');
  expect(button().getAttribute('role')).toBe('switch');
  expect(button().textContent).toBe('Auto-merge');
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
  // The knob is already where the press takes it.
  expect(button().getAttribute('aria-checked')).toBe('true');
  expect(button().getAttribute('aria-busy')).toBe('true');
  expect(button().disabled).toBe(false);
  expect(document.activeElement).toBe(button());

  draw(row(1, { autoMerge: toggle({ on: true }) }));

  expect(button().getAttribute('aria-disabled')).toBeNull();
  expect(button().getAttribute('aria-checked')).toBe('true');
});

test('one the board says is under way is drawn so, and ignores a press', () => {
  const { draw, button } = setup();
  const said = toggle({ busy: true });

  draw(row(1, { autoMerge: said }));
  button().click();

  expect(button().getAttribute('aria-disabled')).toBe('true');
  expect(said.pressed).toEqual([]);
});

test('one that cannot be used now is inert, focusable, says why and sends nothing', () => {
  const { draw, button } = setup();
  const said = toggle({ on: true, unavailable: 'The merge is under way.' });

  draw(row(1, { autoMerge: said }));
  button().focus();
  button().click();

  expect(button().getAttribute('aria-disabled')).toBe('true');
  expect(button().dataset.unavailable).toBe('true');
  // Not the pending look: no spinner, no busy mark.
  expect(button().getAttribute('aria-busy')).toBeNull();
  expect(button().querySelector('.row-action-spinner')).toBeNull();
  expect(button().getAttribute('aria-checked')).toBe('true');
  expect(button().disabled).toBe(false);
  expect(button().title).toContain('The merge is under way.');
  expect(document.activeElement).toBe(button());
  expect(said.pressed).toEqual([]);

  draw(row(1, { autoMerge: toggle({ on: true }) }));
  button().click();

  expect(button().getAttribute('aria-disabled')).toBeNull();
  expect(button().dataset.unavailable).toBeUndefined();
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
  ['an unarmed Update branch', { update: action() }],
  ['a board-built control ahead', { built: { leading: [built('lead')] } }],
])('is first in the action bar, with %s', (_, over) => {
  const { draw, find } = setup();

  draw(row(1, { autoMerge: toggle(), ...(over as object) }));

  const bar = [...find('.row-action-bar').children];
  expect(bar).toHaveLength(2);
  expect(bar[0]?.classList).toContain('row-action-toggle');
});

test('the dialog buttons hold while merging: inert, the reason joins the title, a press goes nowhere', () => {
  const make = (label: string, title = '') => {
    const button = document.createElement('button');
    button.textContent = label;
    button.title = title;
    document.body.appendChild(button);
    return button;
  };
  const cancel = make('Cancel auto-merge', 'The forge merges it.');
  const enable = make('Enable auto-merge');
  const merge = make('Merge');
  const pressed: string[] = [];
  for (const b of [cancel, enable, merge])
    b.addEventListener('click', () => pressed.push(b.textContent ?? ''));
  const named: [string, HTMLElement | null][] = [
    ['merge', merge],
    ['auto_merge', enable],
    ['cancel_auto_merge', cancel],
    ['rerun_checks', null],
  ];

  holdIfMerging(named, { phase: 'idle' });
  cancel.click();
  expect(cancel.getAttribute('aria-disabled')).toBeNull();
  expect(pressed).toEqual(['Cancel auto-merge']);

  pressed.length = 0;
  holdIfMerging(named, { phase: 'merging' });
  for (const b of [cancel, enable, merge]) b.click();

  expect(cancel.getAttribute('aria-disabled')).toBe('true');
  expect(enable.getAttribute('aria-disabled')).toBe('true');
  expect(merge.getAttribute('aria-disabled')).toBeNull();
  expect(cancel.title).toBe(`${MERGE_UNDER_WAY} The forge merges it.`);
  expect(enable.title).toBe(MERGE_UNDER_WAY);
  expect(pressed).toEqual(['Merge']);
});
