import { afterEach, expect, test } from 'vitest';
import { createTitleHover } from '#lib/title-hover.js';
import { createRowCells } from './index.js';

// The board still builds and clears its rows by hand, so what is drawn into a
// row has to be let go of by hand too.

const item = {
  forge: 'github',
  author: 'demo-user',
  authorUrl: 'https://example.com/demo-user',
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-02T00:00:00Z',
};

const titleHover = createTitleHover();
const cells = createRowCells({
  ago: (iso) => `at ${iso.slice(8, 10)}`,
  titleHover,
});

function host(): HTMLElement {
  const el = document.createElement('div');
  document.body.appendChild(el);
  return el;
}

afterEach(() => {
  cells.destroy();
  document.body.replaceChildren();
});

test('draws the author and both times into the host at once', () => {
  const el = host();
  cells.draw(el, item);

  expect([...el.children].map((c) => c.textContent)).toEqual([
    'demo-user',
    'Createdat 01',
    'Updatedat 02',
  ]);
  // The cells touch, as the hand-built ones did: no text between them.
  expect(el.textContent).toBe('demo-userCreatedat 01Updatedat 02');
  expect(el.querySelector('a.author-link')?.getAttribute('href')).toBe(
    item.authorUrl,
  );
});

test('prune lets go of the hosts that left the page, and only those', () => {
  const gone = host();
  const kept = host();
  cells.draw(gone, item);
  cells.draw(kept, item);

  gone.remove();
  cells.prune();

  expect(gone.childElementCount).toBe(0);
  expect(kept.childElementCount).toBe(3);
});

test('destroy lets go of every host', () => {
  const el = host();
  cells.draw(el, item);

  cells.destroy();

  expect(el.childElementCount).toBe(0);
});
