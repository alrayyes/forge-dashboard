import { flushSync, tick } from 'svelte';
import { afterEach, expect, test } from 'vitest';
import { createTitleHover } from '#lib/title-hover.js';
import { type CloseOffer, createRowCells } from './index.js';
import { type Part, pullRow as row } from './pull-row-fixture.js';

// A row's Close is drawn by the row from what the board offers, first in the
// action bar. A kept row keeps it, so a redraw leaves focus alone.

const cells = createRowCells({
  ago: (iso) => iso,
  titleHover: createTitleHover(),
  prefetch: { enter: () => {}, leave: () => {} },
});

const wide = { oneLine: false, phone: false };

/** A press that records the buttons it came from. */
function open() {
  const pressed: HTMLButtonElement[] = [];
  return {
    kind: 'open' as const,
    id: 'close-arm-x',
    pressed,
    press: (button: HTMLButtonElement) => void pressed.push(button),
  };
}

function locked(retry?: () => void): CloseOffer {
  return { kind: 'locked', reason: 'The token may not write here.', retry };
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

// A component's own style adds a hash class; it is not what is checked.
const classes = (el: Element) =>
  [...el.children].map((c) => c.className.replace(/ svelte-\w+/g, ''));

afterEach(() => {
  cells.destroy();
  document.body.replaceChildren();
});

test('stands first in the action bar, in its group, with the closed glyph', () => {
  const { draw, find, button } = setup();

  draw(row(1, { close: open(), built: { actions: [built('other')] } }));

  expect(classes(find('.row-action-bar'))).toEqual([
    'row-action-group close-group',
    'other',
  ]);
  expect(classes(find('.close-group'))).toEqual(['row-action close']);
  expect(button().type).toBe('button');
  expect(button().id).toBe('close-arm-x');
  expect(button().textContent).toBe('Close pull request');
  expect(button().getAttribute('aria-disabled')).toBeNull();
  const glyph = button().firstElementChild as SVGElement;
  expect(glyph.tagName).toBe('svg');
  expect(glyph.getAttribute('aria-hidden')).toBe('true');
  expect(glyph.querySelectorAll('circle,path')).toHaveLength(6);
});

test('makes the action bar by itself', () => {
  const { draw, find, button } = setup();

  draw(row(1, { close: open() }));

  expect(find('.row-action-bar > .close-group').firstElementChild).toBe(
    button(),
  );
});

test('a press tells the board, with the button it came from', async () => {
  const { draw, button } = setup();
  const said = open();
  draw(row(1, { close: said }));
  button().focus();

  button().click();
  await tick();

  expect(said.pressed).toEqual([button()]);
  expect(document.activeElement).toBe(button());
});

test('is the same button after a redraw, with its focus', () => {
  const { draw, button } = setup();
  draw(row(1, { close: open() }), row(2));
  const held = button();
  held.focus();
  const next = open();

  draw(row(2), row(1, { close: next }));

  expect(button()).toBe(held);
  expect(document.activeElement).toBe(held);
  held.click();
  expect(next.pressed).toEqual([held]);
});

test('a locked one stays reachable and says why', () => {
  const { draw, find, button } = setup();

  draw(row(1, { close: locked() }));

  const wrap = find('.row-action-bar > .row-action-locked.close-group');
  expect(classes(wrap)).toEqual([
    'row-action',
    'row-action-reason-text',
    'info',
  ]);
  expect(button().textContent).toBe('Close pull request');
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
    'Why Close pull request is locked',
  );
  info.click();
  flushSync();
  expect(find('[role="status"]').textContent).toContain(
    'The token may not write here.',
  );
});

test('a locked one that can be tried again is a live Retry', () => {
  const { draw, find, button } = setup();
  let retried = 0;

  draw(row(1, { close: locked(() => retried++) }));
  button().click();

  expect(retried).toBe(1);
  expect(button().textContent).toBe('Retry');
  expect(button().getAttribute('aria-disabled')).toBeNull();
  expect(button().getAttribute('aria-describedby')).toBe(
    find('.row-action-reason-text').id,
  );
});

test('goes, and its bar with it, when nothing is offered', () => {
  const { draw, find, button } = setup();
  draw(row(1, { close: open() }));

  draw(row(1));

  expect(button()).toBeNull();
  expect(find('.row-action-bar')).toBeNull();
});
