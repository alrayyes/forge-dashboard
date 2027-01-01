import { tick } from 'svelte';
import { afterEach, expect, test } from 'vitest';
import { createTitleHover } from '#lib/ui/title-hover.js';
import { createRowCells } from './index.js';
import { type Part, pullRow as row } from './pull-row-fixture.js';

// The queue button (#756) is drawn by the row, from the words and the request
// the board offers. A kept row keeps it, so a redraw leaves focus and a
// request in flight alone.

const cells = createRowCells({
  ago: (iso) => iso,
  titleHover: createTitleHover(),
  prefetch: { enter: () => {}, leave: () => {} },
});

const wide = { oneLine: false, phone: false };

/** A request the test answers when it likes. */
function offer(label = 'Queue update for 10:00') {
  const sent: ((took: boolean) => void)[] = [];
  return {
    label,
    sent,
    send: () => new Promise<boolean>((answer) => sent.push(answer)),
  };
}

function setup() {
  const el = document.createElement('div');
  document.body.appendChild(el);
  const list = cells.pullList<never>(el);
  const draw = (...parts: Part[]) => list.draw(parts, wide);
  const button = (n = 1) =>
    el.querySelector<HTMLButtonElement>(
      `.row[data-pr-key$="#${n}"] .status-cell > button`,
    ) as HTMLButtonElement;
  return { el, draw, button };
}

/** Lets an answered request, and what follows it, reach the page. */
async function answer(request: (took: boolean) => void, took: boolean) {
  request(took);
  await Promise.resolve();
  await tick();
}

const pending = (button: Element) => button.getAttribute('aria-disabled');

afterEach(() => {
  cells.destroy();
  document.body.replaceChildren();
});

test('ends the status cell, and holds the place its Cancel takes over', () => {
  const { el, draw, button } = setup();

  draw(row(1, { queue: offer() }));

  expect(el.querySelector('.status-cell')?.lastElementChild).toBe(button());
  expect(button().textContent).toBe('Queue update for 10:00');
  expect(button().type).toBe('button');
  expect(button().classList).toContain('row-action');
  expect(button().dataset.focusSlot).toBe('queued-action');
  expect(pending(button())).toBeNull();
});

test('is the same button after a redraw, with its focus, slot and new words', () => {
  const { draw, button } = setup();
  draw(row(1, { queue: offer() }), row(2));
  const held = button();
  held.focus();

  draw(row(2), row(1, { queue: offer('Queue update for 11:00') }));

  expect(button()).toBe(held);
  expect(document.activeElement).toBe(held);
  expect(held.textContent).toBe('Queue update for 11:00');
  expect(held.dataset.focusSlot).toBe('queued-action');
});

test('goes when nothing is offered', () => {
  const { draw, button } = setup();
  draw(row(1, { queue: offer() }));

  draw(row(1));

  expect(button()).toBeNull();
});

test('sends once, and stays focused and pending, through a redraw too', async () => {
  const { draw, button } = setup();
  const first = offer();
  const next = offer();
  draw(row(1, { queue: first }));
  button().focus();

  button().click();
  await tick();
  button().click();
  draw(row(1, { queue: next }));
  button().click();

  expect(first.sent).toHaveLength(1);
  expect(next.sent).toHaveLength(0);
  expect(pending(button())).toBe('true');
  expect(button().disabled).toBe(false);
  expect(document.activeElement).toBe(button());
});

test('can be tried again once the request is refused', async () => {
  const { draw, button } = setup();
  const said = offer();
  draw(row(1, { queue: said }));
  button().click();

  await answer(said.sent[0], false);

  expect(pending(button())).toBeNull();
  button().click();
  expect(said.sent).toHaveLength(2);
});

test('an accepted request stays pending until the row is drawn again', async () => {
  const { draw, button } = setup();
  const said = offer();
  draw(row(1, { queue: said }));
  button().click();

  await answer(said.sent[0], true);

  expect(pending(button())).toBe('true');
  button().click();
  expect(said.sent).toHaveLength(1);

  draw(row(1, { queue: offer() }));

  expect(pending(button())).toBeNull();
});
