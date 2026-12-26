import { afterEach, expect, test, vi } from 'vitest';
import type { PullRequestItem } from './data/wire';
import { wireMergeSame } from './wire-merge-same';

// The group's "Merge N" asks up the page; this opens the confirmation over the
// pull requests the board holds under those keys (#6208).

const item = (number: number, ci = 'success') =>
  ({
    forge: 'github',
    repo: `acme/r${number}`,
    number,
    title: 'Bump vite to v8.1.0',
    headSha: `sha-${number}`,
    ci,
  }) as PullRequestItem;

const keyOf = (number: number) => `github:acme/r${number}#${number}`;

afterEach(() => document.body.replaceChildren());

function setup(...items: PullRequestItem[]) {
  const root = document.body.appendChild(document.createElement('div'));
  root.id = 'pr-rows';
  for (const [i] of items.entries()) {
    root.insertAdjacentHTML(
      'beforeend',
      `<div class="row" data-pr-key="${keyOf(i + 1)}"><button type="button" id="details-trigger-${i + 1}">Pull ${i + 1}</button></div>`,
    );
  }
  const merge = vi.fn(async () => ({ kind: 'merged' }) as const);
  wireMergeSame({
    root,
    find: (key) => items.find((it) => keyOf(it.number) === key),
    offer: () => ({ kind: 'open', id: 'm', press: () => {} }),
    merge,
  });
  const ask = () =>
    root.dispatchEvent(
      new CustomEvent('merge-same-title', {
        bubbles: true,
        detail: { keys: items.map((it) => keyOf(it.number)) },
      }),
    );
  return { root, merge, ask };
}

const dialog = () =>
  document.querySelector<HTMLDialogElement>(
    'dialog.merge-same-dialog',
  ) as HTMLDialogElement;

const button = (name: string) =>
  [...dialog().querySelectorAll('button')].find(
    (found) => found.textContent?.trim() === name,
  ) as HTMLButtonElement;

test('nothing is made until a group asks', () => {
  setup(item(1), item(2));

  expect(dialog()).toBeNull();
});

test('asking opens the confirmation over those pull requests, merging none', () => {
  const { ask, merge } = setup(item(1), item(2, 'failure'));

  ask();

  expect(dialog().open).toBe(true);
  expect(dialog().querySelector('h2')?.textContent).toContain(
    'Merge 1 pull request?',
  );
  expect(dialog().querySelectorAll('li')).toHaveLength(2);
  expect(dialog().querySelector('b')?.textContent).toBe('Bump vite to v8.1.0');
  expect(merge).not.toHaveBeenCalled();
});

test('confirming merges each at the commit it was shown at', async () => {
  const { ask, merge } = setup(item(1), item(2));
  ask();

  button('Merge 2').click();

  await vi.waitFor(() => expect(merge).toHaveBeenCalledTimes(2));
  expect(merge.mock.calls).toEqual([
    [expect.objectContaining({ number: 1 }), 'sha-1'],
    [expect.objectContaining({ number: 2 }), 'sha-2'],
  ]);
});

test('a second group reuses the one dialog', () => {
  const { ask } = setup(item(1), item(2));

  ask();
  button('Cancel').click();
  ask();

  expect(document.querySelectorAll('dialog.merge-same-dialog')).toHaveLength(1);
});

// Done still has focus when the dialog's close event runs.
test('closing from a button with its opener gone focuses a member row title', () => {
  const { ask, root } = setup(item(1), item(2));
  ask();
  root.querySelector('.row')?.remove();

  dialog().close();

  return vi.waitFor(() =>
    expect(document.activeElement?.id).toBe('details-trigger-2'),
  );
});

test('closing with its opener gone focuses a member row title', () => {
  const { ask, root } = setup(item(1), item(2));
  ask();
  (document.activeElement as HTMLElement).blur();
  root.querySelector('.row')?.remove();

  dialog().close();

  return vi.waitFor(() =>
    expect(document.activeElement?.id).toBe('details-trigger-2'),
  );
});
