import { afterEach, expect, test } from 'vitest';
import { keepingFocus } from './keep-focus.js';

// keepingFocus sees rows by their key alone, so these draw plain rows by hand:
// an issue row carries data-issue-key, a pull request row data-pr-key.

function list(id: string, keys: string[]) {
  const el = document.createElement('div');
  el.id = id;
  document.body.appendChild(el);
  el.append(...keys.map(rowFor));
  return el;
}

function rowFor(key: string) {
  const row = document.createElement('div');
  row.className = 'row';
  row.dataset.issueKey = key;
  const title = document.createElement('button');
  title.id = `details-trigger-${key}`;
  row.append(title);
  const chip = document.createElement('button');
  chip.className = 'label-chip';
  row.append(chip);
  return row;
}

afterEach(() => document.body.replaceChildren());

test('an issue row drawn anew is not taken for one that left', () => {
  const el = list('issue-rows', ['a', 'b']);
  el.querySelector<HTMLElement>('[data-issue-key="a"] .label-chip')?.focus();

  keepingFocus(el, () => el.firstElementChild?.replaceWith(rowFor('a')));

  // Its chip has no id to be found by, and its row is still there: the focus
  // is not sent to the next row's title.
  expect(document.activeElement).toBe(document.body);
});

test('an issue row that left sends focus to the next issue row', () => {
  const el = list('issue-rows', ['a', 'b']);
  el.querySelector<HTMLElement>('[data-issue-key="a"] .label-chip')?.focus();

  keepingFocus(el, () => el.firstElementChild?.remove());

  expect(document.activeElement).toBe(el.querySelector('#details-trigger-b'));
});

test('the issue list is named Issues when its last row leaves', () => {
  const el = list('issue-rows', ['a']);
  el.querySelector<HTMLElement>('.label-chip')?.focus();

  keepingFocus(el, () => el.replaceChildren());

  expect(document.activeElement).toBe(el);
  expect(el.getAttribute('aria-label')).toBe('Issues');
});
