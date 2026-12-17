import { flushSync, tick } from 'svelte';
import { afterEach, expect, test } from 'vitest';
import { createTitleHover } from '#lib/title-hover.js';
import { createRowCells, type RenovateOffer } from './index.js';
import { type Part, pullRow as row } from './pull-row-fixture.js';

// A row's Renovate control, the rebase request and its cancel, is drawn by the
// row from what the board offers: in the action bar, or in the status block
// where it clears the warning. A kept row keeps it, so a redraw leaves focus
// alone.

const cells = createRowCells({
  ago: (iso) => iso,
  titleHover: createTitleHover(),
  prefetch: { enter: () => {}, leave: () => {} },
});

const wide = { oneLine: false, phone: false };

const status = {
  id: 'status-1',
  message: 'Behind the base branch',
  fix: true,
  stacked: false,
  earlier: null,
};

/** A request that records the buttons it was pressed from. */
function rebase() {
  const pressed: HTMLButtonElement[] = [];
  return {
    label: 'Renovate: Rebase',
    pending: false,
    pressedLabel: 'Rebase requested',
    pressed,
    press: (button: HTMLButtonElement) => void pressed.push(button),
  };
}

function cancel(pending = false) {
  const pressed: HTMLButtonElement[] = [];
  return {
    label: pending ? 'Cancelling…' : 'Cancel Renovate rebase',
    pending,
    pressed,
    press: (button: HTMLButtonElement) => void pressed.push(button),
  };
}

const locked: RenovateOffer = {
  label: 'Renovate: Rebase',
  lock: 'The token may not write here.',
};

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
  return {
    el,
    draw,
    find,
    button: button as (n?: number) => HTMLButtonElement,
  };
}

// A component's own style adds a hash class; it is not what is checked.
const classes = (el: Element) =>
  [...el.children].map((c) => c.className.replace(/ svelte-\w+/g, ''));

afterEach(() => {
  cells.destroy();
  document.body.replaceChildren();
});

test('stands in the action bar between what the board puts there', () => {
  const { draw, find, button } = setup();

  draw(
    row(1, {
      renovate: rebase(),
      built: { leading: [built('merge')], actions: [built('update')] },
    }),
  );

  expect(classes(find('.row-action-bar'))).toEqual([
    'merge',
    'row-action',
    'update',
  ]);
  expect(button().textContent).toBe('Renovate: Rebase');
  expect(button().type).toBe('button');
  expect(button().dataset.focusSlot).toBe('renovate-rebase');
  expect(button().getAttribute('aria-disabled')).toBeNull();
});

test('makes the action bar by itself', () => {
  const { draw, find, button } = setup();

  draw(row(1, { renovate: rebase() }));

  expect(find('.row-action-bar').firstElementChild).toBe(button());
});

test('fills the status block where it clears the warning', () => {
  const { draw, find, button } = setup();

  draw(row(1, { status, renovateFix: rebase() }));

  expect(find('.status-area-fix').firstElementChild).toBe(button());
  expect(find('.row-action-bar')).toBeNull();
});

test('a locked one stays reachable and says why', () => {
  const { draw, find, button } = setup();

  draw(row(1, { renovate: locked }));

  const wrap = find('.row-action-bar > .row-action-locked');
  expect(wrap.dataset.focusSlot).toBe('renovate-rebase');
  expect(classes(wrap)).toEqual([
    'row-action',
    'row-action-reason-text',
    'info',
  ]);
  expect(button().textContent).toBe('Renovate: Rebase');
  expect(button().type).toBe('button');
  expect(button().disabled).toBe(false);
  expect(button().getAttribute('aria-disabled')).toBe('true');
  const reason = find('.row-action-reason-text');
  expect(button().getAttribute('aria-describedby')).toBe(reason.id);
  expect(reason.id).not.toBe('');
  expect(reason.textContent).toBe('The token may not write here.');
  expect(find('.row-action-locked-hint')).toBeNull();
  expect(find('[role="tooltip"]')).toBeNull();
  const info = find('button.info-button');
  expect(info.getAttribute('aria-label')).toBe(
    'Why Renovate: Rebase is locked',
  );
  info.click();
  flushSync();
  expect(find('[role="status"]').textContent).toContain(
    'The token may not write here.',
  );
});

test('is the same button after a redraw, with its focus, slot and new words', () => {
  const { draw, button } = setup();
  draw(row(1, { renovate: rebase() }), row(2));
  const held = button();
  held.focus();
  const next = cancel();

  draw(row(2), row(1, { renovate: next }));

  expect(button()).toBe(held);
  expect(document.activeElement).toBe(held);
  expect(held.textContent).toBe('Cancel Renovate rebase');
  expect(held.dataset.focusSlot).toBe('renovate-rebase');
  held.click();
  expect(next.pressed).toEqual([held]);
});

test('keeps the focus in the status block through a redraw', () => {
  const { draw, button } = setup();
  draw(row(1, { status, renovateFix: rebase() }));
  const held = button();
  held.focus();

  draw(row(1, { status, renovateFix: rebase() }));

  expect(button()).toBe(held);
  expect(document.activeElement).toBe(held);
});

test('a pressed request is said and sent once until the row is drawn again', async () => {
  const { draw, button } = setup();
  const said = rebase();
  draw(row(1, { renovate: said }));
  button().focus();

  button().click();
  await tick();
  button().click();

  expect(said.pressed).toEqual([button()]);
  expect(button().textContent).toBe('Rebase requested');
  expect(button().getAttribute('aria-disabled')).toBe('true');
  expect(button().disabled).toBe(false);
  expect(document.activeElement).toBe(button());

  draw(row(1, { renovate: rebase() }));

  expect(button().textContent).toBe('Renovate: Rebase');
  expect(button().getAttribute('aria-disabled')).toBeNull();
});

test('a pending one ignores a press', () => {
  const { draw, button } = setup();
  const said = cancel(true);
  draw(row(1, { renovate: said }));

  button().click();

  expect(said.pressed).toHaveLength(0);
  expect(button().textContent).toBe('Cancelling…');
  expect(button().getAttribute('aria-disabled')).toBe('true');
});

test('goes, and its bar with it, when nothing is offered', () => {
  const { draw, find, button } = setup();
  draw(row(1, { renovate: rebase() }));

  draw(row(1));

  expect(button()).toBeNull();
  expect(find('.row-action-bar')).toBeNull();
});
