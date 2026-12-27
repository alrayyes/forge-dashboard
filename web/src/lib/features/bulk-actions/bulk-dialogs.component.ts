import axe from 'axe-core';
import { flushSync, mount, unmount } from 'svelte';
import { afterEach, expect, test } from 'vitest';
import BulkDialogs from './BulkDialogs.svelte';

// The confirm dialogs behind the header's bulk buttons, with the status line
// each one speaks through. What each dialog does is tested beside it. What is
// pinned here is which dialogs a page draws, how they are named and how they
// stand before the first opening.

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

// The dialogs are fetched once the page is drawn.
async function drawWithDialogs(view: 'pulls' | 'bots') {
  const el = draw(view);
  await expect.poll(() => el.querySelector('#rerun-all-dialog')).not.toBeNull();
  return el;
}

function dialogs(el: HTMLElement) {
  return [...el.querySelectorAll('dialog')].map((d) => d.id);
}

test('the pull requests page draws the Update and Rerun dialogs', async () => {
  expect(dialogs(await drawWithDialogs('pulls'))).toEqual([
    'update-all-dialog',
    'rerun-all-dialog',
  ]);
});

test('the bot page draws the Rebase and Rerun dialogs', async () => {
  expect(dialogs(await drawWithDialogs('bots'))).toEqual([
    'rebase-all-dialog',
    'rerun-all-dialog',
  ]);
});

test.each([
  [
    'pulls',
    'update',
    'Auto-update all is on, so Auto-update is on for every pull request here and its switches are locked.',
  ],
  [
    'bots',
    'rebase',
    'Auto-rebase all is on, so Auto-update is on for every bot pull request here and its switches are locked.',
  ],
] as const)(
  'on %s one line says why the switches are locked',
  (view, kind, words) => {
    const el = document.body.appendChild(document.createElement('div'));
    const part = mount(BulkDialogs, { target: el, props: { view } });
    mounted.push(part);
    flushSync();
    const line = () => el.querySelector('#page-auto-update-line');
    expect(line()).toBeNull();

    part.keptLine(kind, true);
    expect(line()?.textContent?.replace(/\s+/g, ' ').trim()).toBe(words);

    part.keptLine(kind, false);
    expect(line()).toBeNull();
  },
);

test('the line is a full-width band that sits on the first row', () => {
  const el = draw('pulls');
  const part = mounted.at(-1) as unknown as {
    keptLine: (kind: 'update', on: boolean) => void;
  };
  part.keptLine('update', true);
  flushSync();
  const style = getComputedStyle(
    el.querySelector('#page-auto-update-line') as HTMLElement,
  );

  expect(style.margin).toBe('0px');
  expect(style.borderRadius).toBe('0px');
  expect(style.borderBottomWidth).toBe('1px');
  expect(style.paddingLeft).toBe('18px');
  expect(style.paddingRight).toBe('18px');
});

test.each(['light', 'dark'] as const)(
  'the line is axe clean in %s',
  async (scheme) => {
    document.documentElement.setAttribute('data-theme', scheme);
    const el = draw('pulls');
    el.style.background = 'var(--surface)';
    el.style.color = 'var(--ink)';
    const part = mounted.at(-1) as unknown as {
      keptLine: (kind: 'update', on: boolean) => void;
    };
    part.keptLine('update', true);
    flushSync();

    const { violations } = await axe.run(
      el.querySelector('#page-auto-update-line') as HTMLElement,
      { runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] },
    );
    expect(violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
    document.documentElement.removeAttribute('data-theme');
  },
);

test('the other pages draw none', () => {
  const el = draw('releases');

  expect(dialogs(el)).toEqual([]);
  expect(el.querySelector('[role="status"]')).toBeNull();
  expect(dialogs(draw('issues'))).toEqual([]);
});

test('each dialog has a status line and a title that names it', async () => {
  const el = await drawWithDialogs('bots');

  for (const verb of ['rebase-all', 'rerun-all']) {
    const status = el.querySelector(`#${verb}-status`);
    expect(status?.getAttribute('role')).toBe('status');
    expect(status?.classList.contains('sr-only')).toBe(false);
    expect(
      el.querySelector(`#${verb}-dialog`)?.getAttribute('aria-labelledby'),
    ).toBe(`${verb}-title`);
    expect(el.querySelector(`#${verb}-title`)?.tagName).toBe('H2');
  }
});

test('each dialog has its buttons and lists', async () => {
  const pulls = await drawWithDialogs('pulls');
  for (const id of [
    'update-all-cancel',
    'update-all-confirm',
    'rerun-all-cancel',
    'rerun-all-confirm',
  ])
    expect(pulls.querySelector<HTMLButtonElement>(`#${id}`)?.type).toBe(
      'button',
    );
  expect(pulls.querySelector('#update-all-confirm')?.textContent?.trim()).toBe(
    'Update',
  );
  expect(pulls.querySelector('#update-all-cancel')?.textContent?.trim()).toBe(
    'Cancel',
  );
  expect(pulls.querySelector('ul#update-all-list')?.children.length).toBe(0);

  const bots = await drawWithDialogs('bots');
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

test('Rerun has its intro, checking line, plan and result before it opens', async () => {
  const el = await drawWithDialogs('bots');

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

test('an Update all asked for before the dialogs arrive still opens', async () => {
  draw('pulls');
  const part = mounted.at(-1) as unknown as {
    openUpdateAll: (rows: [], onconfirm: () => void) => void;
  };

  part.openUpdateAll([], () => {});

  await expect
    .poll(() => document.querySelector('#update-all-dialog[open]'))
    .not.toBeNull();
});
