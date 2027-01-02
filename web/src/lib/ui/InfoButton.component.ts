import axe from 'axe-core';
import { createRawSnippet, flushSync, mount, unmount } from 'svelte';
import { afterEach, expect, test } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import '../../../.storybook/app-styles.ts';
import InfoButton from './InfoButton.svelte';

// The one ⓘ (#5883): a button that opens a short explanation on click, tap or
// Enter/Space, closes on Escape or a press outside, and tells a screen reader
// when it opens. Nothing opens on hover.

let part: ReturnType<typeof mount> | undefined;

const text = (html: string) => createRawSnippet(() => ({ render: () => html }));

function show() {
  const host = document.createElement('div');
  host.style.padding = '40px';
  host.innerHTML = '<button type="button" id="elsewhere">Elsewhere</button>';
  document.body.append(host);
  part = mount(InfoButton, {
    target: host,
    props: {
      label: 'About rebase bots',
      children: text('<span>Sends a bot its own rebase.</span>'),
    },
  });
  flushSync();
  return host;
}

const button = (host: HTMLElement) =>
  host.querySelector('button.info-button') as HTMLButtonElement;
const live = (host: HTMLElement) =>
  host.querySelector('[role="status"]') as HTMLElement;

afterEach(() => {
  if (part) void unmount(part);
  part = undefined;
  document.body.replaceChildren();
});

test('starts closed: a named button, collapsed, and an empty live region', async () => {
  await page.viewport(1280, 800);
  const host = show();

  expect(button(host).getAttribute('aria-label')).toBe('About rebase bots');
  expect(button(host).getAttribute('aria-expanded')).toBe('false');
  expect(button(host).textContent?.trim()).toBe('ⓘ');
  expect(live(host).textContent?.trim()).toBe('');
});

test('a click opens the explanation in the live region and a second click closes it', async () => {
  await page.viewport(1280, 800);
  const host = show();

  button(host).click();
  flushSync();
  expect(button(host).getAttribute('aria-expanded')).toBe('true');
  expect(live(host).textContent).toContain('Sends a bot its own rebase.');

  button(host).click();
  flushSync();
  expect(button(host).getAttribute('aria-expanded')).toBe('false');
  expect(live(host).textContent?.trim()).toBe('');
});

test('Enter and Space open it from the keyboard, and focus stays on the button', async () => {
  await page.viewport(1280, 800);
  const host = show();

  button(host).focus();
  await userEvent.keyboard('{Enter}');
  expect(button(host).getAttribute('aria-expanded')).toBe('true');
  expect(document.activeElement).toBe(button(host));
  await userEvent.keyboard(' ');
  expect(button(host).getAttribute('aria-expanded')).toBe('false');
});

test('Escape closes it and keeps focus on the button', async () => {
  await page.viewport(1280, 800);
  const host = show();

  button(host).click();
  flushSync();
  await userEvent.keyboard('{Escape}');
  expect(button(host).getAttribute('aria-expanded')).toBe('false');
  expect(document.activeElement).toBe(button(host));
});

test('a press outside closes it', async () => {
  await page.viewport(1280, 800);
  const host = show();

  button(host).click();
  flushSync();
  (host.querySelector('#elsewhere') as HTMLElement).dispatchEvent(
    new PointerEvent('pointerdown', { bubbles: true }),
  );
  flushSync();
  expect(button(host).getAttribute('aria-expanded')).toBe('false');
});

test('hovering opens nothing', async () => {
  await page.viewport(1280, 800);
  const host = show();

  button(host).dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
  button(host).dispatchEvent(new MouseEvent('mouseenter'));
  flushSync();
  expect(button(host).getAttribute('aria-expanded')).toBe('false');
  expect(live(host).textContent?.trim()).toBe('');
});

for (const width of [1280, 390]) {
  test(`open and closed pass axe, with a target of ${width === 390 ? 44 : 24}px at ${width}px`, async () => {
    await page.viewport(width, 800);
    const host = show();

    const min = width === 390 ? 44 : 24;
    const box = button(host).getBoundingClientRect();
    expect(box.width).toBeGreaterThanOrEqual(min);
    expect(box.height).toBeGreaterThanOrEqual(min);
    expect((await axe.run(host)).violations).toEqual([]);

    button(host).click();
    flushSync();
    expect((await axe.run(host)).violations).toEqual([]);
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(
      document.documentElement.clientWidth,
    );
  });
}
