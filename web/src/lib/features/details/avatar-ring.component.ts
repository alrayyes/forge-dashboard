import axe from 'axe-core';
import { createRawSnippet, flushSync, mount, unmount } from 'svelte';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { teachShippedForges } from '../../forges-fixture';
import DetailsComments from './DetailsComments.svelte';
import DetailsHeader from './DetailsHeader.svelte';
import { reactiveProps } from './header-props.svelte.js';

// A picture of a person or a bot sits in a 1px ring on a light backing, so
// dark or transparent artwork reads: 24px in the issue dialog's Filed by line,
// 32px in a comment (#6856). The pictures are read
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

function filer() {
  const el = host();
  mounted.push(
    mount(DetailsHeader, {
      target: el,
      props: reactiveProps({
        target: {
          forge: 'alpha',
          repo: 'acme/widgets',
          url: 'https://example.com/acme/widgets/issues/7',
        },
        title: 'A bug',
        refText: '#7',
        isRelease: false,
        stateWord: null,
        byline: {
          label: 'Filed by',
          name: 'octocat',
          avatar: avatar(),
          url: 'https://example.com/octocat',
        },
        brokenFilerAvatar: false,
        mergedGlyph: createRawSnippet(() => ({ render: () => '<svg></svg>' })),
        onClose: () => {},
      } as never),
    }),
  );
  flushSync();
  return el;
}

function comment() {
  const el = host();
  mounted.push(
    mount(DetailsComments, {
      target: el,
      props: reactiveProps({
        comments: [
          {
            id: 'c1',
            author: { login: 'alice', avatarUrl: avatar(), url: '' },
            createdAt: new Date().toISOString(),
            updatedAt: null,
            edited: false,
            truncated: false,
            text: 'Looks good.',
            reactions: {
              thumbsUp: { count: 0, logins: [] },
              thumbsDown: { count: 0, logins: [] },
            },
          },
        ],
        commentCount: 1,
        commentsTruncated: false,
        html: { c1: '<p>Looks good.</p>' },
        forgeId: 'alpha',
        forgeLabel: 'Alpha',
        url: 'https://example.com/acme/widgets/pull/7',
        landedId: null,
        lineNote: null,
        brokenAvatars: {},
        shown: null,
      } as never),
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
  {
    name: 'the issue dialog',
    draw: filer,
    selector: 'img.filer-avatar',
    size: 24,
  },
  { name: 'a comment', draw: comment, selector: 'img.avatar', size: 32 },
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

test('the dialog avatars add nothing to a screen reader and pass axe', async () => {
  const head = filer();
  expect(head.querySelector('img.filer-avatar')?.getAttribute('alt')).toBe('');
  const result = await axe.run(
    [head.querySelector('.details-author') as Element, comment()],
    { runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] },
  );
  expect(result.violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
});
