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
const ref = {
  forge: 'github',
  repo: 'demo-owner/demo-repo',
  subject: 'pull-request',
  number: 7,
} as const;
const prefetched: unknown[] = [];
const cells = createRowCells({
  ago: (iso) => `at ${iso.slice(8, 10)}`,
  titleHover,
  prefetch: {
    enter: (entered) => prefetched.push(entered),
    leave: () => prefetched.push('leave'),
  },
});

function host(): HTMLElement {
  const el = document.createElement('div');
  document.body.appendChild(el);
  return el;
}

afterEach(() => {
  cells.destroy();
  document.body.replaceChildren();
  prefetched.length = 0;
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

// A redraw shortly after a failed load doesn't ask for the logo again (#5124).
// Its own URL: a failure is remembered for the whole page.
test('a failed logo is not requested again on redraw', async () => {
  const url = 'https://avatars.githubusercontent.com/u/2';
  const first = host();
  cells.drawRepo(first, repo, url);
  first.querySelector('img')?.dispatchEvent(new Event('error'));
  await expect.poll(() => first.querySelector('img')).toBeNull();

  const second = host();
  cells.drawRepo(second, repo, url);

  expect(second.querySelector('img')).toBeNull();
  expect(second.querySelector('.repo-name')?.textContent).toBe(repo.repo);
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

const pr = {
  number: 7,
  title: 'chore(main): release 0.74.2',
  behind: true,
  labels: [
    { name: 'Bug', color: 'd73a4a' },
    { name: 'docs', color: '' },
    { name: 'third', color: 'ededed' },
    { name: 'fourth', color: 'ededed' },
  ],
};

function drawTitle(
  el: HTMLElement,
  over: Partial<Parameters<typeof cells.drawTitle>[1]> = {},
) {
  const opened: string[] = [];
  const picked: string[] = [];
  cells.drawTitle(el, {
    item: pr,
    triggerId: 'details-trigger-x',
    activeLabel: '',
    detailsRef: ref,
    onOpen: (id) => opened.push(id),
    onLabelClick: (name) => picked.push(name),
    ...over,
  });
  return { opened, picked };
}

test('draws the open button and the first three label chips at once', () => {
  const el = host();
  drawTitle(el);

  const title = el.querySelector('button.title') as HTMLButtonElement;
  expect(title.type).toBe('button');
  expect(title.id).toBe('details-trigger-x');
  expect(title.getAttribute('aria-label')).toBe(`#7 ${pr.title}`);
  expect(title.querySelector('.title-text > .num')?.textContent).toBe('#7');
  // One real space, and nothing else between the parts or the chips.
  expect(el.textContent).toBe(`#7 ${pr.title}Bugdocsthird`);
});

test('a label chip shows its colour, unless it is the one filtering', () => {
  const el = host();
  drawTitle(el, { activeLabel: 'bug' });
  const [bug, docs, third] = el.querySelectorAll('.label-chip');

  expect(bug?.classList.contains('active')).toBe(true);
  expect(bug?.getAttribute('aria-pressed')).toBe('true');
  expect(bug?.hasAttribute('style')).toBe(false);
  expect(docs?.hasAttribute('style')).toBe(false);
  expect(docs?.getAttribute('aria-pressed')).toBe('false');
  expect(docs?.getAttribute('aria-label')).toBe('Filter by label: docs');
  expect(third?.getAttribute('style')).toBe(
    'background-color: rgb(237, 237, 237); border-color: rgb(237, 237, 237); color: rgb(0, 0, 0);',
  );
});

test('the title opens its dialog and a chip filters by its label', () => {
  const el = host();
  const { opened, picked } = drawTitle(el);

  el.querySelector<HTMLElement>('button.title')?.click();
  el.querySelector<HTMLElement>('.label-chip')?.click();

  expect(opened).toEqual(['details-trigger-x']);
  expect(picked).toEqual(['Bug']);
  expect(prefetched).toEqual(['leave']);
});

test('a drag across the title does not open it', async () => {
  const el = host();
  const { opened } = drawTitle(el);
  // Listeners go on just after the mount.
  await Promise.resolve();
  const title = el.querySelector('button.title');
  const at = (type: string, clientX: number) =>
    title?.dispatchEvent(
      new MouseEvent(type, { bubbles: true, clientX, detail: 1 }),
    );

  at('pointerdown', 0);
  at('click', 40);

  expect(opened).toEqual([]);
});

test('resting on the title reads its details early, and focus does at once', async () => {
  const el = host();
  drawTitle(el);
  const title = el.querySelector('button.title') as HTMLButtonElement;

  // The board focuses a row's title in the same turn it draws it.
  title.focus();
  title.blur();
  await Promise.resolve();
  title.dispatchEvent(new PointerEvent('pointerenter'));
  title.dispatchEvent(new PointerEvent('pointerleave'));

  expect(prefetched).toEqual([ref, 'leave', ref, 'leave']);
});

test('draws the release version and the behind note after what is there', () => {
  const el = host();
  drawTitle(el);
  el.appendChild(document.createElement('hr'));
  cells.drawRelease(el, pr);

  expect(el.querySelector('hr + span.release-version')?.textContent).toBe(
    'v0.74.2',
  );
  expect(el.querySelector('p.release-behind-note')?.textContent).toMatch(
    /^Behind the base branch\. .* Update branch brings it up to date\.$/,
  );
});

test('a title with no version, up to date, draws no release details', () => {
  const el = host();
  cells.drawRelease(el, { title: 'Fix a thing', behind: false });

  expect(el.childElementCount).toBe(0);
});

test('both parts drawn into one title cell are let go of with it', () => {
  const el = host();
  drawTitle(el);
  cells.drawRelease(el, pr);

  el.remove();
  cells.prune();

  expect(el.childElementCount).toBe(0);
});
