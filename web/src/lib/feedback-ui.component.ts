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
