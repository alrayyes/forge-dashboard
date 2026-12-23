import { afterEach, expect, test } from 'vitest';
import { createActionLocks } from './action-locks.js';

// The buttons built here (Rerun, a queued request, a locked Update branch or
// Renovate in the dialog) are tied to their reasons by a running id. Two that
// share one would both read out the first one's reason (#5883).

afterEach(() => document.body.replaceChildren());

test('each of several locked buttons, on a row and in the dialog, is described by its own reason', () => {
  let scope = '';
  const locks = createActionLocks({
    idScope: () => scope,
    updatingLock: () => null,
    forges: () => [],
    failureShown: () => false,
    refresh: () => Promise.resolve(),
    showError: () => {},
  });
  const built = () => [
    // Behind a tip on a row, printed in the dialog.
    locks.lockedActionButton('Rerun failed checks', `${scope}rerun`),
    locks.lockedActionButton('Update branch', `${scope}update`),
    // Printed wherever it is, with what happens next.
    locks.lockedActionButton('Merge', `${scope}merge.`, undefined, 'next'),
  ];

  document.body.append(...built());
  scope = 'dlg-';
  document.body.append(...built());

  const told = [...document.querySelectorAll('button')].map(
    (button) =>
      document.getElementById(button.getAttribute('aria-describedby') ?? '')
        ?.textContent,
  );
  expect(told).toEqual([
    'rerun',
    'update',
    'merge.next',
    'dlg-rerun',
    'dlg-update',
    'dlg-merge.next',
  ]);
});

// A finger opens the reason a locked button carries on a row, a touch
// elsewhere closes it, and a stuck :hover is not what keeps it open (#8308).
test('a touch opens the reason behind a locked row button and a touch elsewhere closes it', () => {
  const locks = createActionLocks({
    idScope: () => '',
    updatingLock: () => null,
    forges: () => [],
    failureShown: () => false,
    refresh: () => Promise.resolve(),
    showError: () => {},
  });
  const wrap = locks.lockedActionButton('Rerun failed checks', 'rerun');
  document.body.append(wrap);
  expect(wrap.querySelector('.row-action-reason')).not.toBeNull();
  const touch = (target: Element, type: string) =>
    target.dispatchEvent(
      new PointerEvent(type, {
        pointerType: 'touch',
        bubbles: true,
        isPrimary: true,
      }),
    );
  touch(wrap, 'pointerover');
  expect(wrap.hasAttribute('data-tip-touch')).toBe(true);
  touch(document.body, 'pointerdown');
  expect(wrap.hasAttribute('data-tip-touch')).toBe(false);
});
