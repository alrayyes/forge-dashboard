import axe from 'axe-core';
import { createRawSnippet, flushSync, mount, unmount } from 'svelte';
import { afterEach, expect, test } from 'vitest';
import FilterPill from '#lib/FilterPill.svelte';
import FilterToggle from '#lib/ui/FilterToggle.svelte';

// The one control for an on/off filter (#8334): a toggle button, so the name
// stays fixed and aria-pressed carries the state (ARIA APG, Button pattern:
// https://www.w3.org/WAI/ARIA/apg/patterns/button/). It wears the filter
// pill's size, accent tint and focus ring, and takes the pill's 44px phone hit
// area (WCAG 2.5.5, https://www.w3.org/WAI/WCAG22/Understanding/target-size-enhanced).

const parts: ReturnType<typeof mount>[] = [];

afterEach(() => {
  for (const part of parts.splice(0)) void unmount(part);
  document.body.replaceChildren();
  document.documentElement.removeAttribute('data-theme');
});

const words = (text: string) =>
  createRawSnippet(() => ({ render: () => `<span>${text}</span>` }));

function draw(pressed: boolean): HTMLButtonElement {
  const host = document.body.appendChild(document.createElement('div'));
  parts.push(
    mount(FilterToggle, {
      target: host,
      props: { pressed, children: words('Show drafts') },
    }),
  );
  flushSync();
  return host.querySelector('button') as HTMLButtonElement;
}

function drawPill(pressed: boolean): HTMLButtonElement {
  const host = document.body.appendChild(document.createElement('div'));
  parts.push(
    mount(FilterPill, {
      target: host,
      props: { pressed, children: words('Open') },
    }),
  );
  flushSync();
  return host.querySelector('button') as HTMLButtonElement;
}

test('is a button whose state is aria-pressed', () => {
  const off = draw(false);
  expect(off.tagName).toBe('BUTTON');
  expect(off.type).toBe('button');
  expect(off.getAttribute('aria-pressed')).toBe('false');
  expect(off.hasAttribute('role')).toBe(false);
  expect(draw(true).getAttribute('aria-pressed')).toBe('true');
});

test('is as high as a filter pill, on and off', () => {
  const pill = drawPill(false).getBoundingClientRect().height;
  expect(pill).toBe(32);
  expect(draw(false).getBoundingClientRect().height).toBe(pill);
  expect(draw(true).getBoundingClientRect().height).toBe(pill);
});

for (const scheme of ['light', 'dark'] as const) {
  test(`on takes the pill's accent tint, not the browser's blue, ${scheme}`, () => {
    document.documentElement.setAttribute('data-theme', scheme);
    const pill = getComputedStyle(drawPill(true));
    const toggle = getComputedStyle(draw(true));
    expect(toggle.backgroundColor).toBe(pill.backgroundColor);
    expect(toggle.borderTopColor).toBe(pill.borderTopColor);
    expect(toggle.color).toBe(pill.color);
  });

  test(`passes axe, on and off, ${scheme}`, async () => {
    document.documentElement.setAttribute('data-theme', scheme);
    draw(false);
    draw(true);
    const { violations } = await axe.run(document.body);
    expect(violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
  });
}
