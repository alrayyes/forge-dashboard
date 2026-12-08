import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { createKeepPlace } from './keep-place.js';

const scrolledTo = vi.fn();
const { keepPlace, keepFocusAcross } = createKeepPlace(scrolledTo);

// A pull request list of one row, drawn from these controls.
function draw(controls: string, key = 'a') {
  document.getElementById('pr-rows')!.innerHTML =
    `<div class="row" data-pr-key="${key}">${controls}</div>`;
}

const control = (selector: string) =>
  document.querySelector<HTMLElement>(selector)!;

const TITLE = '<button id="details-trigger-a">Title</button>';

beforeEach(() => {
  scrolledTo.mockClear();
  document.body.innerHTML = '<div id="pr-rows"></div>';
});

afterEach(() => {
  document.body.replaceChildren();
  document.body.removeAttribute('style');
  window.scrollTo(0, 0);
});

test('focus returns to the same button in a row drawn anew', () => {
  const merge = `${TITLE}<button class="row-action">Merge</button>`;
  draw(merge);
  control('.row-action').focus();
  keepFocusAcross(() => draw(merge));
  expect(document.activeElement).toBe(control('.row-action'));
});

test('a button that now says something else is found by its slot', () => {
  draw(`${TITLE}<button data-focus-slot="rebase">Rebase</button>`);
  control('[data-focus-slot]').focus();
  keepFocusAcross(() =>
    draw(`${TITLE}<button data-focus-slot="rebase">Cancel</button>`),
  );
  expect(document.activeElement?.textContent).toBe('Cancel');
});

test('the title button takes the focus and slot of a button that went', () => {
  draw(`${TITLE}<button data-focus-slot="rebase">Rebase</button>`);
  control('[data-focus-slot]').focus();
  keepFocusAcross(() =>
    draw(`${TITLE}<span class="wait-chip" tabindex="-1">Waiting</span>`),
  );
  // Not a chip the old focus was in, so the row's title button has it.
  expect(document.activeElement?.id).toBe('details-trigger-a');
  expect(control('#details-trigger-a').dataset.focusSlot).toBe('rebase');
});

test('focus in a wait chip stays with the chip', () => {
  const chip = `${TITLE}<span class="wait-chip" tabindex="-1">Waiting</span>`;
  draw(chip);
  control('.wait-chip').focus();
  keepFocusAcross(() => draw(chip));
  expect(document.activeElement).toBe(control('.wait-chip'));
});

test('focus outside the rows is left alone', () => {
  const outside = document.body.appendChild(document.createElement('button'));
  draw(TITLE);
  outside.focus();
  keepFocusAcross(() => draw(TITLE));
  expect(document.activeElement).toBe(outside);
});

test('a row that grows above the reader does not move their place', () => {
  const list = control('#pr-rows');
  const row = (key: string) =>
    `<div class="row" data-pr-key="${key}" style="height:200px"></div>`;
  list.innerHTML = ['b', 'c', 'd', 'e', 'f', 'g', 'h', 'i'].map(row).join('');
  document.body.style.minHeight = '4000px';
  // Or the browser's own scroll anchoring would hold the row for us.
  document.body.style.overflowAnchor = 'none';
  window.scrollTo(0, 300);
  const before = control('[data-pr-key="c"]').getBoundingClientRect().top;
  keepPlace(() => list.insertAdjacentHTML('afterbegin', row('a')));
  const after = control('[data-pr-key="c"]').getBoundingClientRect().top;
  expect(Math.abs(after - before)).toBeLessThan(1);
  expect(scrolledTo).toHaveBeenCalledWith(window.scrollY);
});

test('a draw at the top of the page scrolls nothing', () => {
  draw(TITLE);
  keepPlace(() => draw(TITLE));
  expect(scrolledTo).not.toHaveBeenCalled();
});
