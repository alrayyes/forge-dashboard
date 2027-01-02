import { flushSync } from 'svelte';
import { afterEach, describe, expect, test } from 'vitest';
import type {
  CloseOffer,
  DependabotCommand,
  MergeOffer,
} from '#lib/data/offers.js';
import { createTitleHover } from '#lib/ui/title-hover.js';
import { createFooterButtons } from './footer-buttons.js';
import { createRowCells } from './index.js';
import { pullRow } from './pull-row-fixture.js';

// Every locked button is tied to its reason by an id. With several locked at
// once, a shared or swapped id leaves every note on screen and reads the wrong
// one out (#5883), so each button's description is followed to its words.

const cells = createRowCells({
  ago: (iso) => iso,
  titleHover: createTitleHover(),
  prefetch: { enter: () => {}, leave: () => {} },
});

const footer = createFooterButtons();

afterEach(() => {
  cells.destroy();
  footer.settle(false);
  document.body.replaceChildren();
});

/** Each locked button under `root`, with what a screen reader is told of it. */
function told(root: Element) {
  return [...root.querySelectorAll('button[aria-disabled="true"]')].map(
    (button) => [
      button.textContent,
      // getElementById, as the description is resolved: the first one wins.
      document.getElementById(button.getAttribute('aria-describedby') ?? '')
        ?.textContent,
    ],
  );
}

const merge = (reason: string, printed: boolean): MergeOffer => ({
  kind: 'locked',
  reason,
  note: printed ? '' : undefined,
});

const close = (reason: string, printed: boolean): CloseOffer => ({
  kind: 'locked',
  reason,
  note: printed ? '' : undefined,
});

const command = (
  label: string,
  reason: string,
  printed = false,
): DependabotCommand => ({ kind: 'locked', label, reason, printed });

/** A row with every button the board can lock, each for its own reason. */
function lockedRow(n: number, printed: boolean) {
  return pullRow(n, {
    mergeAction: merge(`${n}: merge`, printed),
    close: close(`${n}: close`, printed),
    renovate: { label: 'Renovate: Rebase', lock: `${n}: renovate` },
    update: { kind: 'locked', reason: `${n}: update` },
    dependabot: {
      kind: 'split',
      main: command('Dependabot: Rebase', `${n}: rebase`, printed),
      recreate: command('Dependabot: Recreate', `${n}: recreate`),
      toggleId: `toggle-${n}`,
      menuId: `menu-${n}`,
      open: true,
      toggle: () => {},
    },
  });
}

const rowSays = (n: number) => [
  ['Merge', `${n}: merge`],
  ['Close pull request', `${n}: close`],
  ['Renovate: Rebase', `${n}: renovate`],
  ['Update branch', `${n}: update`],
  ['Dependabot: Rebase', `${n}: rebase`],
  ['Dependabot: Recreate', `${n}: recreate`],
];

describe.each([
  ['behind a tip or an info button', false],
  ['printed beside the button', true],
])('reasons %s', (_name, printed) => {
  test('every locked button on two rows is described by its own', () => {
    const el = document.createElement('div');
    document.body.appendChild(el);

    cells
      .pullList<never>(el)
      .draw([lockedRow(1, printed), lockedRow(2, printed)], {
        oneLine: false,
        phone: false,
      });
    flushSync();

    for (const n of [1, 2]) {
      const row = el.querySelector(`.row[data-pr-key$="#${n}"]`) as Element;
      expect(told(row).sort()).toEqual(rowSays(n).sort());
    }
  });
});

test('the dialog footer over a locked row keeps its own reasons', () => {
  const el = document.createElement('div');
  const dialog = document.createElement('div');
  document.body.append(el, dialog);
  cells
    .pullList<never>(el)
    .draw([lockedRow(1, false)], { oneLine: false, phone: false });

  dialog.append(
    footer.merge(merge('footer: merge', false)),
    footer.close(close('footer: close', false)),
    footer.dependabot({
      kind: 'single',
      main: command('Dependabot: Rebase', 'footer: rebase', true),
    }),
    footer.dependabot({
      kind: 'single',
      main: command('Dependabot: Recreate', 'footer: recreate', true),
    }),
  );
  footer.settle(true);
  flushSync();

  expect(told(dialog)).toEqual([
    ['Merge', 'footer: merge'],
    ['Close pull request', 'footer: close'],
    ['Dependabot: Rebase', 'footer: rebase'],
    ['Dependabot: Recreate', 'footer: recreate'],
  ]);
  expect(told(el).sort()).toEqual(rowSays(1).sort());
  footer.destroy();
});
