import axe from 'axe-core';
import { flushSync, mount, unmount } from 'svelte';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { createTitleHover } from '#lib/ui/title-hover.js';
import { teachShippedForges } from '../../data/forges-fixture';
import AuthorAndTimes from './AuthorAndTimes.svelte';

// A picture of a person or a bot sits in a 1px ring on a light backing, so
// dark or transparent artwork reads on a dark row, and it is 24px on a row (#6856). The pictures are read
// straight after they are drawn, before the proxy's refusal removes them, so no
// image server is needed: the ring and the size are style, which a component
// test in a real Chromium under the app's stylesheet can see. A journey would
// only add the network.

// A new address each time: one the proxy refused is left alone for a minute.
let drawn = 0;
const avatar = () => `https://avatars.example.com/u/${++drawn}`;
const mounted: ReturnType<typeof mount>[] = [];

beforeEach(teachShippedForges);
afterEach(() => {
  for (const part of mounted.splice(0)) void unmount(part);
  document.body.replaceChildren();
  document.documentElement.removeAttribute('data-theme');
});

function host() {
  return document.body.appendChild(document.createElement('div'));
}

function row() {
  const el = host();
  mounted.push(
    mount(AuthorAndTimes, {
      target: el,
      props: {
        ago: () => 'now',
        titleHover: createTitleHover(),
        item: {
          forge: 'alpha',
          author: 'release-bot',
          authorUrl: 'https://example.com/release-bot',
          authorAvatarUrl: avatar(),
          createdAt: '2026-01-01T00:00:00Z',
          updatedAt: '2026-01-02T00:00:00Z',
        },
      },
    }),
  );
  flushSync();
  return el;
}

function token(name: string) {
  const probe = document.body.appendChild(document.createElement('i'));
  probe.style.color = `var(${name})`;
  const value = getComputedStyle(probe).color;
  probe.remove();
  return value;
}

const cases = [
  { name: 'a row', draw: row, selector: 'img.author-avatar', size: 24 },
];

for (const scheme of ['light', 'dark']) {
  for (const c of cases) {
    test(`${c.name} draws a ${c.size}px picture in a ring on a backing in ${scheme}`, () => {
      document.documentElement.setAttribute('data-theme', scheme);
      const img = c.draw().querySelector<HTMLImageElement>(c.selector);
      expect(img).not.toBeNull();
      const box = img?.getBoundingClientRect();
      expect([box?.width, box?.height]).toEqual([c.size, c.size]);
      const style = getComputedStyle(img as HTMLImageElement);
      expect(style.borderTopWidth).toBe('1px');
      expect(style.borderTopStyle).toBe('solid');
      expect(style.borderTopColor).toBe(token('--control-border'));
      expect(style.backgroundColor).toBe(token('--avatar-backing'));
      expect(style.borderRadius).toBe('50%');
    });
  }
}

test('a row picture that has loaded keeps its box the size of the placeholder', () => {
  const box = row().querySelector<HTMLElement>('.author-avatar');
  expect(box?.getBoundingClientRect().width).toBe(24);
  box?.classList.add('has-picture');
  expect(box?.getBoundingClientRect().width).toBe(24);
  expect(box?.getBoundingClientRect().height).toBe(24);
});

test('a row avatar adds nothing to a screen reader beside a name and passes axe', async () => {
  const el = row();
  expect(el.querySelector('.author-avatar')?.getAttribute('aria-hidden')).toBe(
    'true',
  );
  const result = await axe.run(el, {
    runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'],
  });
  expect(result.violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
});
