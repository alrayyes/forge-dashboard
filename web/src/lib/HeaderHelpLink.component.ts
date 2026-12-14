import axe from 'axe-core';
import { flushSync, mount, unmount } from 'svelte';
import { afterEach, expect, test } from 'vitest';
import { page } from 'vitest/browser';
import './../../.storybook/app-styles.ts';
import HeaderHelpLink from './HeaderHelpLink.svelte';

// The header's help icon, beside Settings, on a desktop only (#6852). The
// phone gets Help in its More sheet instead, so the header stays as it is.
// The cascade decides which, so a browser test is the lowest layer.

let part: ReturnType<typeof mount> | undefined;

function show(current = false) {
  const nav = document.createElement('nav');
  nav.className = 'app-nav';
  nav.setAttribute('aria-label', 'Main');
  document.body.append(nav);
  part = mount(HeaderHelpLink, { target: nav, props: { current } });
  flushSync();
  return nav;
}

afterEach(() => {
  if (part) void unmount(part);
  part = undefined;
  document.body.replaceChildren();
});

const link = () => page.getByRole('link', { name: 'Help' });

test('at 1280px the header has a Help icon link to /help', async () => {
  await page.viewport(1280, 800);
  const nav = show();

  await expect.element(link()).toBeVisible();
  const a = link().element();
  expect(a.getAttribute('href')).toBe('/help');
  expect(a.getAttribute('title')).toBe('Help');
  expect(a.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
  expect((await axe.run(nav)).violations).toEqual([]);
});

test('on the page itself the link is marked current', async () => {
  await page.viewport(1280, 800);
  show(true);

  await expect.element(link()).toHaveAttribute('aria-current', 'page');
});

test('at 390px the header link is gone', async () => {
  await page.viewport(390, 844);
  const nav = show();

  expect(getComputedStyle(nav).display).toBe('none');
  expect(nav.contains(document.querySelector('a[href="/help"]'))).toBe(true);
});

// Three digit counts fill the header's row up to about 790px, so the icon
// waits for 820px, the width the header's sizes are pinned at (#6852).
test('the header icon is hidden at 819px and shown at 820px', async () => {
  await page.viewport(819, 800);
  const nav = show();
  const a = nav.querySelector('a[href="/help"]');
  expect(a && getComputedStyle(a).display).toBe('none');

  await page.viewport(820, 800);
  await expect.element(link()).toBeVisible();
});
