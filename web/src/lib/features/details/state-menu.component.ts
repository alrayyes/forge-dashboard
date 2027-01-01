import { flushSync, mount, unmount } from 'svelte';
import { afterEach, expect, test } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { AXE_TAGS, dialogAxe } from '../../dialogs/dialog-axe';
import type { StateMenu } from '../../issue-dialog-actions';
import StateMenuPill from './StateMenu.svelte';

// The issue state menu draws an icon before each item's words (#8256). The
// icon is decoration: the item's name stays its label, and an item with no
// icon (the pull request menu) draws none. A real Chromium under the app's
// stylesheet sees the size and colour.

const mounted: ReturnType<typeof mount>[] = [];

const issue: StateMenu = {
  label: 'Open',
  items: [
    {
      id: 'i-done',
      label: 'Close as completed',
      icon: 'check-circle',
      run() {},
    },
    {
      id: 'i-skip',
      label: 'Close as not planned',
      icon: 'not-planned',
      run() {},
    },
    { id: 'i-note', label: 'Close with a comment', icon: 'comment', run() {} },
  ],
};

const reopen: StateMenu = {
  label: 'Closed',
  items: [{ id: 'i-reopen', label: 'Reopen issue', icon: 'reopen', run() {} }],
};

const pull: StateMenu = {
  label: 'Open',
  alongside: true,
  items: [
    { id: 'p-close', label: 'Close pull request', run() {} },
    { id: 'p-note', label: 'Close with a comment', run() {} },
  ],
};

let root: HTMLElement;
const axeFor = dialogAxe(() => root as unknown as HTMLDialogElement);

afterEach(() => {
  for (const part of mounted.splice(0)) void unmount(part);
  document.body.replaceChildren();
  document.documentElement.removeAttribute('data-theme');
  axeFor.reset();
});

async function openMenu(menu: StateMenu, theme: 'light' | 'dark' = 'light') {
  document.documentElement.setAttribute('data-theme', theme);
  root = document.body.appendChild(document.createElement('dialog'));
  root.setAttribute('open', '');
  // The real dialog's own backdrop colour, which the pill sits on.
  root.style.background = 'var(--surface)';
  mounted.push(mount(StateMenuPill, { target: root, props: { menu } }));
  flushSync();
  await userEvent.click(page.getByRole('button', { name: /change state/ }));
  await expect.element(page.getByRole('menu')).toBeVisible();
}

test('each issue item draws a 16px icon before its label, in the secondary ink', async () => {
  await openMenu(issue);

  for (const item of issue.items) {
    const el = document.getElementById(item.id) as HTMLElement;
    const icon = el.querySelector('svg') as SVGElement;
    expect(icon, item.label).not.toBeNull();
    expect(icon.getAttribute('aria-hidden')).toBe('true');
    const box = icon.getBoundingClientRect();
    expect([box.width, box.height]).toEqual([16, 16]);
    const probe = document.body.appendChild(document.createElement('i'));
    probe.style.color = 'var(--ink-2)';
    expect(getComputedStyle(icon).stroke).toBe(getComputedStyle(probe).color);
    probe.remove();
    // Before the words, not after.
    expect(
      icon.getBoundingClientRect().right <=
        (el.lastElementChild as Element).getBoundingClientRect().left + 1,
    ).toBe(true);
  }
});

test('the menu items are named by their labels only', async () => {
  await openMenu(issue);

  for (const item of issue.items) {
    await expect
      .element(page.getByRole('menuitem', { name: item.label, exact: true }))
      .toBeVisible();
  }
});

test('Reopen issue draws the open circle with a dot', async () => {
  await openMenu(reopen);

  const icon = document.querySelector('#i-reopen svg') as SVGElement;
  expect(icon.querySelectorAll('circle').length).toBe(2);
});

test('the pull request menu is unchanged: no icons', async () => {
  await openMenu(pull);

  expect(document.querySelectorAll('[role="menuitem"] svg').length).toBe(0);
});

for (const theme of ['light', 'dark'] as const) {
  for (const width of [390, 768, 1280]) {
    test(`the issue menu passes axe in ${theme} at ${width}px`, async () => {
      await page.viewport(width, 900);
      await openMenu(issue, theme);

      expect(await axeFor.clean(document.body, AXE_TAGS)).toEqual([]);
      expect(await axeFor.contrastClean()).toEqual([]);
    });
  }
}
