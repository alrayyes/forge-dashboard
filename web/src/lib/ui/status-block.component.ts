import { tick } from 'svelte';
import { afterEach, expect, test } from 'vitest';
import { createDrawnParts, createHeaderParts } from './drawn-parts.js';

// The board builds the block itself, with its classes, since it moves the
// block between a row's cells. What is inside is drawn into it, and the board
// still builds the button that goes under the words.

const rows = createDrawnParts();
const dialog = createHeaderParts();

type Draw = Parameters<typeof rows.drawStatusBlock>[1];

function props(over: Partial<Draw> = {}): Draw {
  return {
    id: 'status-area-7',
    message: 'Behind the base branch.',
    fix: false,
    ...over,
  };
}

function block() {
  const area = document.createElement('div');
  area.className = 'status-area';
  return area;
}

function draw(over: Partial<Draw> = {}) {
  const area = block();
  document.body.appendChild(area);
  const fixSlot = rows.drawStatusBlock(area, props(over));
  return { area, fixSlot };
}

// Without Svelte's comment anchors and scoping classes.
const markup = (el: Element) =>
  el.innerHTML
    .replace(/<!--.*?-->/g, '')
    .replace(/ ?svelte-\w+/g, '')
    .replace(/ class=""/g, '');

const icon =
  '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" ' +
  'stroke="currentColor" stroke-width="2" stroke-linecap="round" ' +
  'stroke-linejoin="round" aria-hidden="true">' +
  '<circle cx="12" cy="12" r="10"></circle>' +
  '<path d="M12 16v-4M12 8h.01"></path></svg>';

afterEach(() => {
  rows.destroy();
  dialog.destroy();
  document.body.replaceChildren();
});

test('draws the icon and then the words, in the same turn', () => {
  const { area, fixSlot } = draw();

  expect(markup(area)).toBe(
    `${icon}<span class="status-area-text" id="status-area-7">` +
      '<span class="status-area-message">Behind the base branch.</span></span>',
  );
  expect(area.textContent).toBe('Behind the base branch.');
  expect(area.querySelector('svg')?.namespaceURI).toBe(
    'http://www.w3.org/2000/svg',
  );
  expect(fixSlot).toBeNull();
});

test('says what to do next on a line of its own', () => {
  const { area } = draw({ next: 'Update the branch.' });

  expect(
    [...(area.querySelector('.status-area-text')?.children ?? [])].map((c) => [
      c.className.replace(/ ?svelte-\w+/, ''),
      c.textContent,
    ]),
  ).toEqual([
    ['status-area-message', 'Behind the base branch.'],
    ['status-area-next', 'Update the branch.'],
  ]);
});

test.each(['', null, undefined])('draws no next line for %o', (next) => {
  const { area } = draw({ next });

  expect(area.querySelector('.status-area-next')).toBeNull();
});

test('a message the server left out draws as nothing', () => {
  const { area } = draw({ message: null as unknown as string });

  expect(area.textContent).toBe('');
});

const shape = (area: Element) =>
  area.querySelector('svg')?.getAttribute('data-level');

test.each([
  ['info', ''],
  ['warning', 'Warning: '],
  ['error', 'Error: '],
] as const)('a %s box has its own icon and says so', (level, prefix) => {
  const { area } = draw({ level, message: 'Refused', next: 'No.' });

  expect(shape(area)).toBe(level);
  expect(area.querySelector('.status-area-message')?.textContent).toBe(
    `${prefix}Refused`,
  );
  expect(area.querySelector('.sr-only')?.textContent ?? '').toBe(prefix);
});

test('a stop has an id of its own, and a second fact goes under it', () => {
  const { area } = draw({
    level: 'error',
    message: 'Refused',
    next: 'No.',
    stopId: 'stopped-7',
    second: 'Blocked. Review.',
  });

  expect(area.querySelector('#stopped-7')?.textContent).toBe(
    'Error: RefusedNo.',
  );
  expect(area.querySelector('.status-area-second')?.textContent).toBe(
    'Blocked. Review.',
  );
  expect(area.querySelector('#status-area-7')?.textContent).toBe(
    'Error: RefusedNo.Blocked. Review.',
  );
});

test('hands back an empty slot under the words for the button', () => {
  const { area, fixSlot } = draw({ next: 'Update the branch.', fix: true });
  const text = area.querySelector('.status-area-text') as HTMLElement;

  expect(text.lastElementChild).toBe(fixSlot);
  expect(fixSlot?.className.replace(/ ?svelte-\w+/, '')).toBe(
    'status-area-fix',
  );
  // No anchor either: the board owns everything inside.
  expect(fixSlot?.childNodes.length).toBe(0);
});

test('the words come before what the board appends to the block', () => {
  const { area } = draw();
  const note = document.createElement('span');
  note.className = 'sr-only';
  note.textContent = ' As of an hour ago.';
  area.appendChild(note);

  expect([...area.children].map((c) => c.tagName)).toEqual([
    'svg',
    'SPAN',
    'SPAN',
  ]);
  expect(area.lastElementChild).toBe(note);
});

test('brings the look of what is inside', () => {
  const { area, fixSlot } = draw({ fix: true });
  const button = document.createElement('button');
  button.innerHTML = '<svg viewBox="0 0 16 16"></svg>';
  fixSlot?.appendChild(button);
  const style = (selector: string) =>
    getComputedStyle(area.querySelector(selector) as Element);

  expect(style(':scope > svg').marginTop).toBe('2px');
  expect(style(':scope > svg').flexShrink).toBe('0');
  expect(style('.status-area-text').flexDirection).toBe('column');
  expect(style('.status-area-text').overflowWrap).toBe('anywhere');
  expect(style('.status-area-message').fontWeight).toBe('500');
  expect(style('.status-area-fix').minHeight).toBe('30px');
  expect(style('.status-area-fix').marginTop).toBe('4px');
  // An icon in the board's button is dressed as before.
  expect(style('button svg').marginTop).toBe('2px');
});

test('is let go of once its block leaves the page', () => {
  const { area } = draw();

  rows.prune();
  expect(area.textContent).not.toBe('');

  area.remove();
  rows.prune();

  expect(area.childElementCount).toBe(0);
});

test('in the dialog, a block nobody adopted is let go of after a flush', async () => {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const shown = block();
  dialog.drawStatusBlock(shown, props());
  host.replaceChildren(shown);
  await tick();

  // Built to compare with the one on screen, and thrown away.
  const spare = block();
  dialog.drawStatusBlock(spare, props({ message: 'Spare.' }));
  await tick();

  expect(shown.textContent).toBe('Behind the base branch.');
  expect(spare.textContent).toBe('');

  const next = block();
  dialog.drawStatusBlock(next, props({ message: 'Next.' }));
  host.replaceChildren(next);
  await tick();

  expect(shown.textContent).toBe('');
  expect(next.textContent).toBe('Next.');
});
