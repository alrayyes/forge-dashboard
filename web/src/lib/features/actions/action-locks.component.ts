import axe from 'axe-core';
import { flushSync } from 'svelte';
import { afterEach, expect, test } from 'vitest';
import '../../../../.storybook/app-styles.ts';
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
    // Behind an info button on a row, printed in the dialog.
    locks.lockedActionButton('Rerun failed checks', `${scope}rerun`),
    locks.lockedActionButton('Update branch', `${scope}update`),
    // Printed wherever it is, with what happens next.
    locks.lockedActionButton('Merge', `${scope}merge.`, undefined, 'next'),
  ];

  document.body.append(...built());
  scope = 'dlg-';
  document.body.append(...built());

  const told = [...document.querySelectorAll('button.row-action')].map(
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

// On a row, a locked button keeps its reason behind the one info button: no
// second "i" and no bubble that opens on hover (#5883).
test('a locked row button keeps its reason behind the shared info button', async () => {
  const locks = createActionLocks({
    idScope: () => '',
    updatingLock: () => null,
    forges: () => [],
    failureShown: () => false,
    refresh: () => Promise.resolve(),
    showError: () => {},
  });
  const wrap = locks.lockedActionButton(
    'Rerun failed',
    'The token cannot rerun',
  );
  document.body.append(wrap);
  flushSync();

  const info = wrap.querySelector<HTMLButtonElement>('button.info-button');
  expect(info?.getAttribute('aria-label')).toBe('Why Rerun failed is locked');
  expect(wrap.querySelector('[role="tooltip"]')).toBeNull();
  const described = wrap
    .querySelector('.row-action')
    ?.getAttribute('aria-describedby');
  expect(document.getElementById(described ?? '')?.textContent).toBe(
    'The token cannot rerun',
  );

  info?.click();
  flushSync();
  expect(wrap.querySelector('[role="status"]')?.textContent).toContain(
    'The token cannot rerun',
  );
  const { violations } = await axe.run(wrap);
  expect(violations).toEqual([]);
});

// A Retry is still named for the action it retries.
test('a locked Retry button is explained by the action it stands for', () => {
  const locks = createActionLocks({
    idScope: () => '',
    updatingLock: () => null,
    forges: () => [],
    failureShown: () => false,
    refresh: () => Promise.resolve(),
    showError: () => {},
  });
  const wrap = locks.lockedActionButton(
    'Rerun failed',
    { reason: 'The forge did not answer', code: 'forge_unreachable' },
    () => {},
  );
  document.body.append(wrap);
  flushSync();

  expect(wrap.querySelector('.row-action')?.textContent).toBe('Retry');
  expect(
    wrap.querySelector('button.info-button')?.getAttribute('aria-label'),
  ).toBe('Why Rerun failed is locked');
});
