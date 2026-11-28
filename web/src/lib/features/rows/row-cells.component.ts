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

const repo = { forge: 'github', repo: 'demo-owner/demo-repo' };
const logoUrl = 'https://avatars.githubusercontent.com/u/1';

test('draws the forge badge, logo and name into the host', () => {
  const el = host();
  cells.drawRepo(el, repo, logoUrl);

  expect(el.querySelector('.repo > .forge-badge > .dot')).not.toBeNull();
  expect(el.querySelector('.repo > img.repo-logo + .repo-name')).not.toBeNull();
  // No whitespace: the name follows the forge's label directly.
  expect(el.textContent).toBe('GitHubdemo-owner/demo-repo');
});

// The badge's class names its forge and nothing else, so no style of the
// cell's may reach it and add a scoping class.
test('the forge badge carries only its own classes', () => {
  const el = host();
  cells.drawRepo(el, repo, logoUrl);

  expect(el.querySelector('.forge-badge')?.className).toBe('forge-badge gh');
  expect(el.querySelector('.forge-badge > span')?.className).toBe('dot');
});

test('a logo that fails to load leaves the name alone', async () => {
  const el = host();
  cells.drawRepo(el, repo, logoUrl);

  el.querySelector('img')?.dispatchEvent(new Event('error'));

  await expect.poll(() => el.querySelector('img')).toBeNull();
  expect(el.querySelector('.repo-name')?.textContent).toBe(repo.repo);
});

test("a click on the name goes to the row's title, and a drag does not", async () => {
  const row = host();
  row.className = 'row';
  cells.drawRepo(row, repo, undefined);
  const title = document.createElement('button');
  title.className = 'title';
  row.appendChild(title);
  const passedOn: boolean[] = [];
  title.addEventListener('click', (event) => passedOn.push(event.ctrlKey));
  // Listeners go on just after the mount.
  await Promise.resolve();
  const at = (type: string, clientX: number) =>
    row.querySelector('.repo-name')?.dispatchEvent(
      new MouseEvent(type, {
        bubbles: true,
        clientX,
        detail: 1,
        ctrlKey: true,
      }),
    );

  at('pointerdown', 0);
  at('click', 0);
  at('pointerdown', 0);
  at('click', 40);

  expect(passedOn).toEqual([true]);
});

test('prune lets go of a repository cell whose row left the page', () => {
  const row = host();
  cells.drawRepo(row, repo, undefined);

  row.remove();
  cells.prune();

  expect(row.childElementCount).toBe(0);
});
