import { afterEach, expect, test } from 'vitest';
import { createFeedbackStore } from './feedback.js';
import { mountFeedbackUI } from './feedback-ui.js';

// A row element that stays is decorated again each time the board draws it.

afterEach(() => {
  document.body.replaceChildren();
});

function ownChip(word: string) {
  const chip = document.createElement('span');
  chip.className = 'wait-chip';
  chip.textContent = word;
  return chip;
}

test('a chip set aside by an earlier draw does not come back to the row', () => {
  const list = document.body.appendChild(document.createElement('div'));
  list.id = 'pr-rows';
  const row = list.appendChild(document.createElement('div'));
  row.className = 'row';
  row.innerHTML =
    '<div class="status-cell"><div class="wait-slot"></div></div>';
  const slot = row.querySelector('.wait-slot') as HTMLElement;
  const store = createFeedbackStore();
  const ui = mountFeedbackUI(store, { countdownText: () => '' });
  const ref = { key: 'k', repo: 'demo-owner/demo-repo', number: 1 };
  store.start({
    actionKey: 'merge k',
    ref,
    label: 'Merge',
    kind: 'merge',
    phase: 'working',
    inline: 'Merging',
    message: 'Merging',
  });
  slot.appendChild(ownChip('Old wait'));
  ui.decorateRow(row, 'k');

  // The board draws the row again: the slot is emptied and filled anew.
  slot.replaceChildren(ownChip('New wait'));
  ui.decorateRow(row, 'k');
  store.drop('merge k');
  ui.syncRows();

  expect([...slot.children].map((c) => c.textContent)).toEqual(['New wait']);
});

// A plain armed wait draws no chip of its own (#5886), so the Cancel
// auto-merge toggle is all the row holds in its place.
function armedRowWithToggle() {
  const list = document.body.appendChild(document.createElement('div'));
  list.id = 'pr-rows';
  const row = list.appendChild(document.createElement('div'));
  row.className = 'row';
  row.innerHTML =
    '<button id="details-trigger-k" class="title">Title</button>' +
    '<div class="status-cell"><div class="wait-slot"></div></div>';
  const slot = row.querySelector('.wait-slot') as HTMLElement;
  const toggle = document.createElement('button');
  toggle.dataset.focusSlot = 'cancel-auto-merge';
  toggle.textContent = 'Cancel auto-merge';
  row.appendChild(toggle);
  const store = createFeedbackStore();
  const ui = mountFeedbackUI(store, { countdownText: () => '' });
  const ref = { key: 'k', repo: 'demo-owner/demo-repo', number: 1 };
  store.start({
    actionKey: 'cancel k',
    ref,
    label: 'Cancel auto-merge',
    kind: 'cancel-auto-merge' as never,
    phase: 'working',
    inline: 'Cancelling',
    message: 'Cancelling',
  });
  return { row, slot, toggle, store, ui };
}

// The row's Cancel auto-merge has pressed focus onto the Cancelling chip,
// which stands in for it while the request runs.
function cancelRunning() {
  const made = armedRowWithToggle();
  made.ui.decorateRow(made.row, 'k');
  const chip = made.slot.querySelector<HTMLElement>('.wait-chip');
  if (!chip) throw new Error('the Cancelling chip is not drawn');
  chip.dataset.focusSlot = 'cancel-auto-merge';
  chip.tabIndex = 0;
  chip.focus();
  return made;
}

test('a cancel that went through moves focus to the title when the row had no chip', () => {
  const { row, store, ui } = cancelRunning();
  store.update('cancel k', { phase: 'done', message: 'Cancelled' });
  ui.decorateRow(row, 'k');
  expect(document.activeElement).toBe(row.querySelector('#details-trigger-k'));
});

test('a cancel the forge refused gives focus back to the toggle when the row had no chip', () => {
  const { row, toggle, store, ui } = cancelRunning();
  store.update('cancel k', { phase: 'failed', message: 'Too many requests' });
  ui.decorateRow(row, 'k');
  expect(document.activeElement).toBe(toggle);
});
