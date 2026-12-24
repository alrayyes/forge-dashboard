import { flushSync, mount, unmount } from 'svelte';
import { afterEach, expect, test, vi } from 'vitest';
import ActionsMenu from './ActionsMenu.svelte';
import type { ActionsMenu as Groups } from './actions-menu-types.js';

// The ⋯ menu beside Close (#7282): it opens, moves and closes like the state
// pill's menu, and focus comes back to the button.

const mounted: ReturnType<typeof mount>[] = [];

function draw(groups: Groups) {
  const el = document.body.appendChild(document.createElement('div'));
  mounted.push(mount(ActionsMenu, { target: el, props: { groups } }));
  flushSync();
  const button = el.querySelector<HTMLButtonElement>('button')!;
  const items = () => [
    ...el.querySelectorAll<HTMLElement>('[role="menuitem"]'),
  ];
  return { el, button, items };
}

const item = (id: string, label: string, run = vi.fn(), pending = false) => ({
  id,
  label,
  pending,
  reason: '',
  run,
});

afterEach(() => {
  for (const part of mounted.splice(0)) void unmount(part);
  document.body.replaceChildren();
});

test('the button is named, closed, and opens the menu with focus on the first item', async () => {
  const { button, items, el } = draw([
    [item('a', 'Request rebase')],
    [item('b', 'Hide this pull request'), item('c', 'Hide for 7 days')],
  ]);
  expect(button.getAttribute('aria-label')).toBe('More actions');
  expect(button.getAttribute('aria-expanded')).toBe('false');
  expect(items()).toHaveLength(0);

  button.click();
  await vi.waitFor(() => expect(items()).toHaveLength(3));
  expect(button.getAttribute('aria-expanded')).toBe('true');
  expect(document.activeElement).toBe(items()[0]);
  expect(el.querySelectorAll('[role="separator"]')).toHaveLength(1);
});

test('arrows wrap, Escape closes and returns focus to the button', async () => {
  const { button, items } = draw([[item('a', 'One'), item('b', 'Two')]]);
  button.click();
  await vi.waitFor(() => expect(items()).toHaveLength(2));
  const key = (k: string) =>
    document.activeElement?.dispatchEvent(
      new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }),
    );
  key('ArrowDown');
  expect(document.activeElement).toBe(items()[1]);
  key('ArrowDown');
  expect(document.activeElement).toBe(items()[0]);
  key('ArrowUp');
  expect(document.activeElement).toBe(items()[1]);
  key('Escape');
  flushSync();
  expect(items()).toHaveLength(0);
  expect(document.activeElement).toBe(button);
});

test('choosing an item runs it, closes and refocuses the button', async () => {
  const run = vi.fn();
  const { button, items } = draw([[item('a', 'One', run)]]);
  button.click();
  await vi.waitFor(() => expect(items()).toHaveLength(1));
  items()[0]!.click();
  flushSync();
  expect(run).toHaveBeenCalledOnce();
  expect(items()).toHaveLength(0);
  expect(document.activeElement).toBe(button);
});

test('a pending item stays listed and does nothing', async () => {
  const run = vi.fn();
  const { button, items } = draw([[item('a', 'Cancelling…', run, true)]]);
  button.click();
  await vi.waitFor(() => expect(items()).toHaveLength(1));
  expect(items()[0]!.getAttribute('aria-disabled')).toBe('true');
  items()[0]!.click();
  expect(run).not.toHaveBeenCalled();
});

test('a held item is described by its reason, even when its id has spaces', async () => {
  // A cell with no id of its own falls back to its label, spaces and all.
  const { button, items } = draw([
    [
      {
        ...item('Renovate: Rebase', 'Renovate: Rebase', vi.fn(), true),
        reason: 'Rate limit reached',
      },
    ],
  ]);
  button.click();
  await vi.waitFor(() => expect(items()).toHaveLength(1));

  const ids = (items()[0]?.getAttribute('aria-describedby') ?? '').split(' ');
  expect(ids).toHaveLength(1);
  expect(document.getElementById(ids[0] ?? '')?.textContent?.trim()).toBe(
    'Rate limit reached',
  );
});

const key = (target: Element | null, k: string) =>
  target?.dispatchEvent(
    new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }),
  );

test('Home and End jump to the first and last item', async () => {
  const { button, items } = draw([
    [item('a', 'One'), item('b', 'Two'), item('c', 'Three')],
  ]);
  button.click();
  await vi.waitFor(() => expect(items()).toHaveLength(3));
  key(document.activeElement, 'End');
  expect(document.activeElement).toBe(items()[2]);
  key(document.activeElement, 'Home');
  expect(document.activeElement).toBe(items()[0]);
});

test('Tab closes the menu and lets focus move on', async () => {
  const { button, items } = draw([[item('a', 'One')]]);
  button.click();
  await vi.waitFor(() => expect(items()).toHaveLength(1));
  const event = new KeyboardEvent('keydown', {
    key: 'Tab',
    bubbles: true,
    cancelable: true,
  });
  document.activeElement?.dispatchEvent(event);
  flushSync();
  expect(items()).toHaveLength(0);
  // Not stopped: the browser still moves focus on.
  expect(event.defaultPrevented).toBe(false);
});

test('ArrowDown on the closed button opens the menu on the first item', async () => {
  const { button, items } = draw([[item('a', 'One'), item('b', 'Two')]]);
  button.focus();
  key(button, 'ArrowDown');
  await vi.waitFor(() => expect(items()).toHaveLength(2));
  expect(document.activeElement).toBe(items()[0]);
});

test('a locked item reads its reason once: as the description, not the name', async () => {
  const { button, items } = draw([
    [{ ...item('a', 'Renovate: Rebase', vi.fn(), true), reason: 'Rate limit' }],
  ]);
  button.click();
  await vi.waitFor(() => expect(items()).toHaveLength(1));
  const reason = items()[0]!.querySelector('.actions-menu-reason')!;
  // Still drawn for sighted readers, but out of the accessible name.
  expect(reason.getAttribute('aria-hidden')).toBe('true');
  expect(
    document.getElementById(items()[0]!.getAttribute('aria-describedby')!),
  ).toBe(reason);
});

test('two items with the same id both draw, each with its own reason', async () => {
  const dup = (reason: string) => ({
    ...item('same', 'Same', vi.fn(), true),
    reason,
  });
  const { button, items } = draw([[dup('First')], [dup('Second')]]);
  button.click();
  await vi.waitFor(() => expect(items()).toHaveLength(2));
  const ids = items().map((i) => i.getAttribute('aria-describedby'));
  expect(new Set(ids).size).toBe(2);
});

test('a pending flag that turns on while the page is open holds the item at once', async () => {
  const run = vi.fn();
  const live = { ...item('a', 'Rebase', run), pending: false };
  Object.defineProperty(live, 'pending', {
    get: () => held,
    configurable: true,
  });
  let held = false;
  const { button, items } = draw([[live]]);
  button.click();
  await vi.waitFor(() => expect(items()).toHaveLength(1));
  held = true;
  items()[0]!.click();
  expect(run).not.toHaveBeenCalled();
});
