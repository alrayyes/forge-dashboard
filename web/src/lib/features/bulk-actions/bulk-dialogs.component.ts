import { flushSync, mount, unmount } from 'svelte';
import { afterEach, expect, test } from 'vitest';
import BulkDialogs from './BulkDialogs.svelte';

// The confirm dialogs behind the header's bulk buttons, with the status line
// each one speaks through. Update all's own dialog is tested beside it. The page
// finds the others' parts by id, fills the lists and opens them itself, so what
// is pinned here is the markup it reads and writes: which dialogs a page draws, and the ids and the order they sit in.

const mounted: ReturnType<typeof mount>[] = [];

function draw(view: 'pulls' | 'bots' | 'releases' | 'issues') {
  const el = document.body.appendChild(document.createElement('div'));
  mounted.push(mount(BulkDialogs, { target: el, props: { view } }));
  flushSync();
  return el;
}

afterEach(() => {
  for (const part of mounted.splice(0)) void unmount(part);
  document.body.replaceChildren();
});

function dialogs(el: HTMLElement) {
  return [...el.querySelectorAll('dialog')].map((d) => d.id);
}

test('the pull requests page draws the Update and Rerun dialogs', () => {
  expect(dialogs(draw('pulls'))).toEqual([
    'update-all-dialog',
    'rerun-all-dialog',
  ]);
});

test('the bot page draws the Rebase and Rerun dialogs', () => {
  expect(dialogs(draw('bots'))).toEqual([
    'rebase-all-dialog',
    'rerun-all-dialog',
  ]);
});

test('the other pages draw none', () => {
  const el = draw('releases');

  expect(dialogs(el)).toEqual([]);
  expect(el.querySelector('[role="status"]')).toBeNull();
  expect(dialogs(draw('issues'))).toEqual([]);
});

test('each dialog has a status line and a title that names it', () => {
  const el = draw('bots');

  for (const verb of ['rebase-all', 'rerun-all']) {
    const status = el.querySelector(`#${verb}-status`);
    expect(status?.getAttribute('role')).toBe('status');
    expect(status?.classList.contains('sr-only')).toBe(true);
    expect(
      el.querySelector(`#${verb}-dialog`)?.getAttribute('aria-labelledby'),
    ).toBe(`${verb}-title`);
    expect(el.querySelector(`#${verb}-title`)?.tagName).toBe('H2');
  }
});

test('each dialog has the buttons and lists the page wires', () => {
  const pulls = draw('pulls');
  for (const id of [
    'update-all-cancel',
    'update-all-confirm',
    'rerun-all-cancel',
    'rerun-all-confirm',
  ])
    expect(pulls.querySelector<HTMLButtonElement>(`#${id}`)?.type).toBe(
      'button',
    );
  expect(pulls.querySelector('#update-all-confirm')?.textContent).toBe(
    'Update',
  );
  expect(pulls.querySelector('#update-all-cancel')?.textContent).toBe('Close');
  expect(pulls.querySelector('ul#update-all-list')?.children.length).toBe(0);

  const bots = draw('bots');
  expect(bots.querySelector('#rebase-all-confirm')?.textContent).toBe('Rebase');
  expect(bots.querySelector('#rebase-all-cancel')?.textContent).toBe('Cancel');
  expect(bots.querySelector('ul#rebase-all-list')?.children.length).toBe(0);
  expect(bots.querySelector<HTMLElement>('#rebase-all-left-out')?.hidden).toBe(
    true,
  );
  expect(
    bots
      .querySelector('#rebase-all-left-out-list')
      ?.getAttribute('aria-labelledby'),
  ).toBe('rebase-all-left-out-title');
});

test('Rerun has its intro, checking line, plan and result, as the page leaves them', () => {
  const el = draw('bots');

  expect(el.querySelector('#rerun-all-intro')?.textContent?.trim()).toBe(
    'Restarts only the failed jobs of each pull request, on its own forge.',
  );
  expect(el.querySelector<HTMLElement>('#rerun-all-checking')?.hidden).toBe(
    true,
  );
  expect(el.querySelector('#rerun-all-checking')?.getAttribute('role')).toBe(
    'status',
  );
  expect(el.querySelector('#rerun-all-will-title')?.textContent).toBe(
    'Will rerun',
  );
  expect(el.querySelector('#rerun-all-left-out-title')?.textContent).toBe(
    "Can't rerun",
  );
  expect(el.querySelector<HTMLElement>('#rerun-all-result')?.hidden).toBe(true);
  expect(
    el
      .querySelector('#rerun-all-dialog')
      ?.classList.contains('rebase-all-dialog'),
  ).toBe(true);
});
