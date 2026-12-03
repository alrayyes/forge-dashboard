import { tick } from 'svelte';
import { afterEach, expect, test } from 'vitest';
import { createFooterButtons } from './footer-buttons.js';
import type { MergeOffer } from './index.js';

// The details dialog's footer is built by hand around the controls the row
// draws. Merge is the row's component, put in a node the footer places. Each
// build is kept or let go of once the footer knows whether it was used.

function open() {
  const pressed = { count: 0 };
  return {
    kind: 'open' as const,
    id: 'dlg-merge-arm-x',
    pressed,
    press: () => void pressed.count++,
  };
}

function confirming() {
  const done = { confirmed: 0, cancelled: 0 };
  return {
    kind: 'confirm' as const,
    id: 'dlg-merge-confirm-x',
    number: 1,
    armKey: 'merge:github:demo-owner/demo-repo#1',
    elapsedMs: 0,
    timeoutMs: 8000,
    done,
    confirm: () => {
      done.confirmed++;
      return true;
    },
    cancel: () => void done.cancelled++,
  };
}

/** A footer holding `cells`, as the dialog's does. */
function footerOf(...cells: HTMLElement[]) {
  const footer = document.createElement('div');
  footer.append(...cells);
  document.body.appendChild(footer);
  return footer;
}

const other = () => {
  const node = document.createElement('button');
  node.className = 'other';
  return node;
};

afterEach(() => document.body.replaceChildren());

test('draws a Merge button as the row does, in a node of its own', () => {
  const buttons = createFooterButtons();

  const cell = buttons.merge(open());

  expect(cell.className).toBe('row-action-group');
  const button = cell.firstElementChild as HTMLButtonElement;
  expect(button.id).toBe('dlg-merge-arm-x');
  expect(button.textContent).toBe('Merge');
  expect(button.type).toBe('button');
  buttons.destroy();
});

test('a press reaches the board', () => {
  const buttons = createFooterButtons();
  const said = open();
  const cell = buttons.merge(said);
  footerOf(cell);

  (cell.firstElementChild as HTMLButtonElement).click();

  expect(said.pressed.count).toBe(1);
  buttons.destroy();
});

test('draws the confirm step, whose Confirm and Cancel reach the board', async () => {
  const buttons = createFooterButtons();
  const step = confirming();
  const cell = buttons.merge(step);
  footerOf(cell);

  expect(cell.className).toBe('row-action-group confirm-group');
  const [confirm, cancel] = [...cell.children] as HTMLButtonElement[];
  confirm.click();
  cancel.click();
  await tick();

  expect(step.done).toEqual({ confirmed: 1, cancelled: 1 });
  expect(confirm.textContent).toBe('Merging…');
  buttons.destroy();
});

test('draws a locked one with its reason printed beside it', () => {
  const buttons = createFooterButtons();
  const locked: MergeOffer = { kind: 'locked', reason: 'Not yet.', note: '' };

  const cell = buttons.merge(locked);

  expect(cell.className).toBe('row-action-locked row-action-locked-visible');
  expect(cell.querySelector('.row-action-note-reason')?.textContent).toBe(
    'Not yet.',
  );
  buttons.destroy();
});

test('a build that was used stays, and the one it replaces goes', async () => {
  const buttons = createFooterButtons();
  const first = buttons.merge(open());
  const footer = footerOf(other(), first);
  buttons.settle(true);

  const second = buttons.merge(confirming());
  footer.replaceChildren(other(), second);
  buttons.settle(true);
  await tick();

  expect(footer.children.length).toBe(2);
  expect(footer.lastElementChild).toBe(second);
  expect(second.className).toBe('row-action-group confirm-group');
  buttons.destroy();
});

test('a build that was not used is let go of, and the footer is left alone', async () => {
  const buttons = createFooterButtons();
  const first = buttons.merge(open());
  const footer = footerOf(first, other());
  buttons.settle(true);

  buttons.merge(open());
  buttons.settle(false);
  await tick();

  expect(footer.firstElementChild).toBe(first);
  expect(footer.children.length).toBe(2);
  expect((first.firstElementChild as HTMLElement).id).toBe('dlg-merge-arm-x');
  buttons.destroy();
});

test('letting go of a build leaves its neighbours in the footer', () => {
  const buttons = createFooterButtons();
  const footer = footerOf();
  footer.append(other(), buttons.merge(open()), other());
  buttons.settle(true);

  buttons.destroy();

  expect(footer.querySelectorAll('.other').length).toBe(2);
});

// Svelte leaves a released build's nodes where they are. What it takes away is
// the reaction: a pressed Confirm says Merging only while the build is live.

/** Presses the Confirm of a build and says whether it answered. */
async function answers(cell: HTMLElement) {
  (cell.firstElementChild as HTMLButtonElement).click();
  await tick();
  return (cell.firstElementChild as HTMLElement).textContent === 'Merging…';
}

test('a live build reacts to a press', async () => {
  const buttons = createFooterButtons();
  const cell = buttons.merge(confirming());
  footerOf(cell);
  buttons.settle(true);

  expect(await answers(cell)).toBe(true);
  buttons.destroy();
});

test('a build the footer replaced no longer reacts', async () => {
  const buttons = createFooterButtons();
  const first = buttons.merge(confirming());
  footerOf(first);
  buttons.settle(true);

  buttons.merge(confirming());
  buttons.settle(true);

  expect(await answers(first)).toBe(false);
  buttons.destroy();
});

test('a build that was not used no longer reacts', async () => {
  const buttons = createFooterButtons();
  const unused = buttons.merge(confirming());
  footerOf(unused);

  buttons.settle(false);

  expect(await answers(unused)).toBe(false);
});

test('destroy lets go of what the footer shows', async () => {
  const buttons = createFooterButtons();
  const cell = buttons.merge(confirming());
  footerOf(cell);
  buttons.settle(true);

  buttons.destroy();

  expect(await answers(cell)).toBe(false);
});

test('destroy lets go of a build not yet settled', async () => {
  const buttons = createFooterButtons();
  const cell = buttons.merge(confirming());
  footerOf(cell);

  buttons.destroy();

  expect(await answers(cell)).toBe(false);
});
