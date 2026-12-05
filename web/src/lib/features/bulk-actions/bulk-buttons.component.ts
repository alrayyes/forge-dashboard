import { flushSync, mount, unmount } from 'svelte';
import { afterEach, expect, test } from 'vitest';
import BulkButtons from './BulkButtons.svelte';

// The header's bulk buttons. The page finds each button and its block by id and
// class, hides or shows the block and writes the label itself, so what is
// pinned here is the markup it reads and writes: which block each page draws.

const mounted: ReturnType<typeof mount>[] = [];

function draw(view: 'pulls' | 'bots' | 'releases' | 'issues') {
  const el = document.body.appendChild(document.createElement('div'));
  mounted.push(mount(BulkButtons, { target: el, props: { view } }));
  flushSync();
  return el;
}

afterEach(() => {
  for (const part of mounted.splice(0)) void unmount(part);
  document.body.replaceChildren();
});

function blocks(el: HTMLElement) {
  return [...el.querySelectorAll('.bulk-action')].map((b) => b.className);
}

test('the pull requests page offers Update all and Rerun failed checks', () => {
  const el = draw('pulls');

  expect(blocks(el)).toEqual([
    'update-all bulk-action',
    'rerun-all bulk-action',
  ]);
  expect(el.querySelector('#update-all-button')?.textContent?.trim()).toBe(
    'Update all',
  );
  expect(el.querySelector('#rerun-all-button')?.textContent?.trim()).toBe(
    'Rerun failed checks',
  );
});

test('the bot page offers Rebase all and Rerun failed checks', () => {
  const el = draw('bots');

  expect(blocks(el)).toEqual([
    'rebase-all bulk-action',
    'rerun-all bulk-action',
  ]);
  expect(el.querySelector('#rebase-all-button')?.textContent?.trim()).toBe(
    'Rebase all',
  );
});

test('the other pages offer none', () => {
  expect(blocks(draw('releases'))).toEqual([]);
  expect(blocks(draw('issues'))).toEqual([]);
});

test('every block starts hidden, for the page to show', () => {
  const el = draw('bots');

  for (const block of el.querySelectorAll<HTMLElement>('.bulk-action'))
    expect(block.hidden).toBe(true);
});

test('each button is a plain button that says it opens a dialog', () => {
  const el = draw('bots');

  for (const id of ['rebase-all-button', 'rerun-all-button']) {
    const button = el.querySelector<HTMLButtonElement>(`#${id}`);
    expect(button?.type).toBe('button');
    expect(button?.getAttribute('aria-haspopup')).toBe('dialog');
    expect(button?.parentElement?.classList.contains('bulk-action')).toBe(true);
  }
});

test('Rebase all is described by a summary the page fills', () => {
  const el = draw('bots');
  const summary = el.querySelector('#rebase-all-summary');

  expect(
    el.querySelector('#rebase-all-button')?.getAttribute('aria-describedby'),
  ).toBe('rebase-all-summary');
  expect(summary?.classList.contains('sr-only')).toBe(true);
  expect(summary?.querySelector('p.rebase-all-headline')).not.toBeNull();
  expect(
    summary?.querySelector<HTMLElement>('p.rebase-all-reason')?.hidden,
  ).toBe(true);
  expect(
    el.querySelector('ul.strip-chips.rebase-all-chips.sr-only'),
  ).not.toBeNull();
});

test('all of it sits in one bulk-actions wrapper', () => {
  const el = draw('pulls');

  expect(el.querySelector(':scope > .bulk-actions')?.children.length).toBe(2);
});
