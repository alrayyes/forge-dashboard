import { mount, unmount } from 'svelte';
import { afterEach, describe, expect, test } from 'vitest';
import { avatarSrc, noteImageFailed } from '#lib/ui/avatar.js';
import { createTitleHover } from '#lib/ui/title-hover.js';
import AuthorAndTimes from './AuthorAndTimes.svelte';

// A long author name ends in an ellipsis with or without an avatar, and
// carries its full name as hover text while it is cut. The cell is drawn in a
// box of a fixed width, which is all the row gives it.
// Moved from tests/author-name-ellipsis.spec.ts (#5931).
// Ticket #3238.

const LONG = 'Alexandria Barthelemy-Montgomery de la Vega y Castellanos';
const SHORT = 'ann';
const AVATAR = 'https://avatars.example.com/u/1';
const BROKEN = 'https://avatars.example.com/broken';

const titleHover = createTitleHover();
const mounted: ReturnType<typeof mount>[] = [];

afterEach(async () => {
  await Promise.all(mounted.splice(0).map((each) => unmount(each)));
  document.body.replaceChildren();
});

function draw(width: number, author: string, authorAvatarUrl = '') {
  const el = document.createElement('div');
  el.style.width = `${width}px`;
  document.body.appendChild(el);
  mounted.push(
    mount(AuthorAndTimes, {
      target: el,
      props: {
        ago: () => 'now',
        titleHover,
        item: {
          forge: 'alpha',
          author,
          authorUrl: 'https://example.com/someone',
          authorAvatarUrl,
          createdAt: '2026-01-01T00:00:00Z',
          updatedAt: '2026-01-02T00:00:00Z',
        },
      },
    }),
  );
  return el.querySelector('span.author-name') as HTMLElement;
}

// Retries until the name is laid out and wider than its box.
async function expectCut(span: HTMLElement) {
  expect(getComputedStyle(span).textOverflow).toBe('ellipsis');
  await expect
    .poll(() => span.clientWidth > 0 && span.scrollWidth > span.clientWidth)
    .toBe(true);
}

for (const width of [150, 300]) {
  describe(`author names in a cell ${width}px wide`, () => {
    test('a long name with no avatar ends in an ellipsis and carries its full name', async () => {
      const name = draw(width, LONG);
      await expectCut(name);
      await expect.poll(() => name.getAttribute('title')).toBe(LONG);
    });

    test('a long name beside an avatar ends in an ellipsis and carries its full name', async () => {
      const name = draw(width, LONG, AVATAR);
      expect(document.querySelector('.author-avatar')).not.toBeNull();
      await expectCut(name);
      await expect.poll(() => name.getAttribute('title')).toBe(LONG);
    });

    test('a name beside an avatar that failed to load still ends in an ellipsis', async () => {
      // The address the proxy refused is left alone, so no picture is drawn.
      noteImageFailed(avatarSrc('alpha', BROKEN) as string);
      const name = draw(width, LONG, BROKEN);
      expect(document.querySelector('img.author-avatar')).toBeNull();
      await expectCut(name);
    });

    test('a name that fits carries no hover text', async () => {
      const name = draw(width, SHORT);
      expect(name.clientWidth).toBeGreaterThan(0);
      expect(name.scrollWidth).toBeLessThanOrEqual(name.clientWidth);
      await new Promise((resolve) => setTimeout(resolve, 100));
      expect(name.hasAttribute('title')).toBe(false);
    });
  });
}
