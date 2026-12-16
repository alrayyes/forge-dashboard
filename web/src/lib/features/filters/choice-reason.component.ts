import { afterEach, beforeEach, expect, test } from 'vitest';
import { isLocked, showChoiceReason } from './choice-reason.js';
import { NO_MATCH_REASON } from './offers.js';

// A locked choice (#7341) takes focus but no press, so a tap has to say why.
// Real Chromium, since the note is DOM and the dismissal is pointer and key
// events.
let pill: HTMLButtonElement;

beforeEach(() => {
  document.body.innerHTML = `
    <div class="filter-group" role="group" aria-label="Forge">
      <div class="filter-pills">
        <button type="button" aria-disabled="true" data-pill="forgejo">Forgejo</button>
        <button type="button" data-pill="github">GitHub</button>
      </div>
    </div>`;
  pill = document.querySelector('[data-pill=forgejo]') as HTMLButtonElement;
});

afterEach(() => document.body.replaceChildren());

const note = () => document.getElementById('filter-no-match-note');

test('reads a locked choice by its aria-disabled', () => {
  expect(isLocked(pill)).toBe(true);
  expect(
    isLocked(document.querySelector('[data-pill=github]') as Element),
  ).toBe(false);
});

test('shows the reason as a polite status beside the group', () => {
  showChoiceReason(pill);

  expect(note()?.textContent).toBe(NO_MATCH_REASON);
  expect(note()?.getAttribute('role')).toBe('status');
  expect(
    note()?.previousElementSibling?.classList.contains('filter-group'),
  ).toBe(true);
});

test('shows one note however often it is pressed', () => {
  showChoiceReason(pill);
  showChoiceReason(pill);

  expect(document.querySelectorAll('#filter-no-match-note')).toHaveLength(1);
});

test.each([
  [
    'a press elsewhere',
    () =>
      document.body.dispatchEvent(
        new PointerEvent('pointerdown', { bubbles: true }),
      ),
  ],
  [
    'Escape',
    () =>
      document.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
      ),
  ],
  [
    'focus leaving the choice',
    () => pill.dispatchEvent(new FocusEvent('focusout')),
  ],
])('takes the note away on %s', (_name, act) => {
  showChoiceReason(pill);
  act();

  expect(note()).toBeNull();
});

test('keeps the note through any other key', () => {
  showChoiceReason(pill);
  document.dispatchEvent(
    new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }),
  );

  expect(note()).not.toBeNull();
});
