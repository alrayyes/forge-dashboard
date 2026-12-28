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

test('a row that leaves the reader for the top does not take the page with it', () => {
  const list = control('#pr-rows');
  const row = (key: string) =>
    `<div class="row" data-pr-key="${key}" style="height:200px"></div>`;
  list.innerHTML = ['b', 'c', 'd', 'e', 'f', 'g', 'h', 'i'].map(row).join('');
  document.body.style.minHeight = '4000px';
  document.body.style.overflowAnchor = 'none';
  // e is the first row on screen.
  window.scrollTo(0, control('[data-pr-key="e"]').offsetTop + 10);
  const before = control('[data-pr-key="f"]').getBoundingClientRect().top;
  keepPlace(() => list.prepend(control('[data-pr-key="e"]')));
  const after = control('[data-pr-key="f"]').getBoundingClientRect().top;
  expect(Math.abs(after - before)).toBeLessThan(1);
});

// The rows of these keys, each with a title button and a Merge button.
function drawRows(...keys: string[]) {
  document.getElementById('pr-rows')!.innerHTML = keys
    .map(
      (key) =>
        `<div class="row" data-pr-key="${key}"><button id="details-trigger-${key}">Title</button><button class="row-action">Merge</button></div>`,
    )
    .join('');
}

test.each([
  { left: ['a', 'c'], focused: 'details-trigger-c' },
  { left: ['a'], focused: 'details-trigger-a' },
  { left: [], focused: 'title-filter' },
])(
  'when the row goes and leaves $left, $focused takes the focus',
  ({ left, focused }) => {
    document.body.insertAdjacentHTML('beforeend', '<input id="title-filter">');
    drawRows('a', 'b', ...left.slice(1));
    control('[data-pr-key="b"] .row-action').focus();
    keepFocusAcross(() => drawRows(...left));
    expect(document.activeElement?.id).toBe(focused);
  },
);

test('focus on a link is found again in the row', () => {
  draw(`${TITLE}<a href="#x">Link</a>`);
  control('a').focus();
  keepFocusAcross(() => draw(`${TITLE}<a href="#x">Link</a>`));
  expect(document.activeElement?.id).toBe('details-trigger-a');
});

test('a hidden button is passed over for the title button', () => {
  draw(`${TITLE}<button class="row-action">Merge</button>`);
  control('.row-action').focus();
  keepFocusAcross(() =>
    draw(
      `${TITLE}<span hidden><button class="row-action">Merge</button></span>`,
    ),
  );
  expect(document.activeElement?.id).toBe('details-trigger-a');
});

test('the same button wins over the one now in its slot', () => {
  const merge = '<button data-focus-slot="s">Merge</button>';
  draw(`${TITLE}${merge}`);
  control('[data-focus-slot]').focus();
  keepFocusAcross(() =>
    draw(`${TITLE}<button data-focus-slot="s">Other</button>${merge}`),
  );
  expect(document.activeElement?.textContent).toBe('Merge');
});

const CHIP = '<span class="wait-chip" tabindex="-1">Waiting</span>';

test('a wait chip that had focus gives it to a Renovate rebase button', () => {
  draw(`${TITLE}${CHIP}`);
  control('.wait-chip').focus();
  keepFocusAcross(() =>
    draw(`${TITLE}<button data-focus-slot="renovate-rebase">Cancel</button>`),
  );
  expect(document.activeElement?.textContent).toBe('Cancel');
});

test('a hidden wait chip does not take the focus', () => {
  draw(`${TITLE}${CHIP}`);
  control('.wait-chip').focus();
  keepFocusAcross(() =>
    draw(`${TITLE}<span class="wait-chip" tabindex="-1" hidden>Waiting</span>`),
  );
  expect(document.activeElement?.id).toBe('details-trigger-a');
});

test('focus on the Cancel auto-merge control goes on to the chip', () => {
  draw(
    `${TITLE}<span data-focus-slot="cancel-auto-merge" tabindex="-1">Cancel</span>`,
  );
  control('[data-focus-slot]').focus();
  keepFocusAcross(() => draw(`${TITLE}${CHIP}`));
  expect(document.activeElement).toBe(control('.wait-chip'));
  expect(control('.wait-chip').dataset.focusSlot).toBe('cancel-auto-merge');
});

test('the reader is held by the next row when the top one goes', () => {
  const list = control('#pr-rows');
  const row = (key: string) =>
    `<div class="row" data-pr-key="${key}" style="height:200px"></div>`;
  list.innerHTML = ['b', 'c', 'd', 'e', 'f', 'g', 'h', 'i'].map(row).join('');
  document.body.style.minHeight = '4000px';
  document.body.style.overflowAnchor = 'none';
  window.scrollTo(0, 300);
  const before = control('[data-pr-key="d"]').getBoundingClientRect().top;
  keepPlace(() => {
    control('[data-pr-key="c"]').remove();
    list.insertAdjacentHTML('afterbegin', row('a') + row('a2'));
  });
  const after = control('[data-pr-key="d"]').getBoundingClientRect().top;
  expect(Math.abs(after - before)).toBeLessThan(1);
});
