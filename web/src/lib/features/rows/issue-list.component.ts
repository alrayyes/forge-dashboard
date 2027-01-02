import { flushSync, mount, unmount } from 'svelte';
import { SvelteMap } from 'svelte/reactivity';
import { afterEach, expect, test, vi } from 'vitest';
import {
  registerForgeCapabilities,
  resetForgeCapabilities,
} from '#lib/data/forges.js';
import ForgeBadge from '#lib/ForgeBadge.svelte';
import {
  type LinkedPullRequest,
  linkedRow,
} from '#lib/linked-pull-requests.js';
import { FAILED_IMAGE_MS } from '#lib/ui/avatar.js';
import { createTitleHover } from '#lib/ui/title-hover.js';
import { createRowCells, type IssuePart } from './index.js';

// The issue list is one keyed list: a draw with new data keeps the elements of
// the rows that stay, and what the reader has focus on with them.

let now = 'at';
const cells = createRowCells({
  ago: (iso) => `${now} ${iso.slice(8, 10)}`,
  titleHover: createTitleHover(),
  prefetch: { enter: () => {}, leave: () => {} },
});

const REPO = 'demo-owner/demo-repo';

const pull = (number: number, title = ''): LinkedPullRequest => ({
  forge: 'github',
  repo: REPO,
  number,
  title,
  draft: false,
  ci: 'success',
  checks: { passed: 2, running: 0, waiting: 0, failed: 0 },
  awaitingWorkflowApproval: false,
  checksIncomplete: false,
  pageUrl: `/pull-requests.html?pr=${number}`,
});

type Issue = {
  number: number;
  title: string;
  labels: string[];
  linked: LinkedPullRequest[];
  avatar?: string;
};

const issue = (number: number, over: Partial<Issue> = {}): Issue => ({
  number,
  title: `Issue ${number}`,
  labels: ['bug', 'docs'],
  linked: [],
  ...over,
});

const opened: string[] = [];

function row(it: Issue): IssuePart<LinkedPullRequest> {
  const item = {
    forge: 'github',
    repo: REPO,
    number: it.number,
    title: it.title,
    labels: it.labels.map((name) => ({ name, color: 'd73a4a' })),
    author: 'demo-user',
    authorUrl: 'https://example.com/demo-user',
    authorAvatarUrl: it.avatar,
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-02T00:00:00Z',
  };
  return {
    kind: 'row',
    row: {
      rowKey: `github/${REPO}#${it.number}`,
      item,
      logoUrl: undefined,
      triggerId: `details-trigger-${it.number}`,
      detailsRef: {
        forge: 'github',
        repo: REPO,
        subject: 'issue',
        number: it.number,
      },
      pills: [linkedRow(`k${it.number}`, REPO, it.linked, () => null)],
      onOpen: () => opened.push(it.title),
      onOpenLinked: () => {},
    },
  };
}

const heading = (count: number): IssuePart<LinkedPullRequest> => ({
  kind: 'heading',
  heading: {
    group: { forge: 'github', repo: REPO, name: REPO, count },
    by: 'repo',
    info: undefined,
    pulls: false,
  },
});

function host() {
  const el = document.createElement('div');
  document.body.appendChild(el);
  return el;
}

const shape = (el: Element) =>
  [...el.children].map(
    (c) => (c as HTMLElement).dataset.issueKey?.split('#')[1] ?? c.tagName,
  );
const rowOf = (el: Element, n: number) =>
  el.querySelector(`[data-issue-key$="#${n}"]`) as HTMLElement;

afterEach(() => {
  resetForgeCapabilities();
  now = 'at';
  opened.length = 0;
  cells.destroy();
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

test('rows and headings are the children of the list, in order', () => {
  const el = host();
  const list = cells.issueList<LinkedPullRequest>(el);

  list.draw([heading(2), row(issue(1)), row(issue(2))]);

  expect(shape(el)).toEqual(['H3', '1', '2']);
});

test('a new draw keeps the elements of the rows that stay, and focus', () => {
  const el = host();
  const list = cells.issueList<LinkedPullRequest>(el);
  list.draw([row(issue(1)), row(issue(2))]);
  const [one, two] = [rowOf(el, 1), rowOf(el, 2)];
  const chip = two.querySelector<HTMLElement>('button.title')!;
  chip.focus();

  list.draw([row(issue(3)), row(issue(1)), row(issue(2, { title: 'New' }))]);

  expect(shape(el)).toEqual(['3', '1', '2']);
  expect(rowOf(el, 1)).toBe(one);
  expect(rowOf(el, 2)).toBe(two);
  expect(two.querySelector('.title-text')?.textContent).toContain('New');
  expect(document.activeElement).toBe(chip);
});

// Moving a row takes the focus off what is in it, so each row is moved with
// the focus on it in turn.
test('focus on a link stays there when the rows swap places', () => {
  const el = host();
  const list = cells.issueList<LinkedPullRequest>(el);
  const rows = (...numbers: number[]) => numbers.map((n) => row(issue(n)));
  list.draw(rows(1, 2, 3));
  for (const n of [1, 2, 3]) {
    const link = rowOf(el, n).querySelector<HTMLElement>(
      'a[href]',
    ) as HTMLElement;
    link.focus();

    list.draw(rows(3, 2, 1));
    expect(document.activeElement).toBe(link);
    list.draw(rows(1, 2, 3));
    expect(document.activeElement).toBe(link);
  }
});

test('a row that leaves goes, and a page change draws only its rows', () => {
  const el = host();
  const list = cells.issueList<LinkedPullRequest>(el);
  list.draw([row(issue(1)), row(issue(2))]);

  list.draw([row(issue(3))]);

  expect(shape(el)).toEqual(['3']);
  list.draw([]);
  expect(el.children).toHaveLength(0);
});

test('a new draw says the times again and answers with the new data', () => {
  const el = host();
  const list = cells.issueList<LinkedPullRequest>(el);
  const it = issue(1);
  list.draw([row(it)]);
  now = 'later';

  list.draw([row(it)]);

  expect(el.querySelector('.activity-when time')?.textContent).toContain(
    'later 02',
  );
  list.draw([row({ ...it, title: 'Renamed' })]);
  el.querySelector<HTMLElement>('button.title')?.click();
  expect(opened).toEqual(['Renamed']);
});

test('a linked pill keeps its button while it says the same, and re-reads', () => {
  const el = host();
  const list = cells.issueList<LinkedPullRequest>(el);
  list.draw([row(issue(1, { linked: [pull(20)] }))]);
  const pill = el.querySelector('button.linked-pr') as HTMLElement;
  pill.focus();

  list.draw([
    row(issue(1, { linked: [{ ...pull(20), draft: true }, pull(21)] })),
  ]);

  const pills = el.querySelectorAll('button.linked-pr');
  expect(pills).toHaveLength(2);
  expect(pills[0]).toBe(pill);
  expect(pill.className).toContain('draft');
  expect(document.activeElement).toBe(pill);
});

test("a pill's tip follows a new title", () => {
  const el = host();
  const list = cells.issueList<LinkedPullRequest>(el);
  list.draw([row(issue(1, { linked: [pull(20, 'Old words')] }))]);

  list.draw([row(issue(1, { linked: [pull(20, 'New words')] }))]);

  expect(el.querySelector('[role="tooltip"]')?.textContent).toContain(
    'New words',
  );
});

test('a repository name answers one click however often it was drawn', () => {
  const el = host();
  const list = cells.issueList<LinkedPullRequest>(el);
  for (let i = 0; i < 3; i++) list.draw([row(issue(1))]);

  el.querySelector<HTMLElement>('.repo-name')?.click();

  expect(opened).toEqual(['Issue 1']);
});

test('replacing rows changes only those, where they stand', () => {
  const el = host();
  const list = cells.issueList<LinkedPullRequest>(el);
  list.draw([row(issue(1)), row(issue(2))]);
  const two = rowOf(el, 2);
  two.querySelector<HTMLElement>('button.title')?.focus();
  now = 'later';

  list.replace([row(issue(2, { title: 'Changed' })), row(issue(9))]);

  expect(shape(el)).toEqual(['1', '2']);
  expect(rowOf(el, 2)).toBe(two);
  expect(two.textContent).toContain('Changed');
  expect(document.activeElement).toBe(two.querySelector('button.title'));
  expect(rowOf(el, 1).textContent).toContain('at 02');
});

test('two rows with one key are both drawn', () => {
  const el = host();
  const list = cells.issueList<LinkedPullRequest>(el);
  list.draw([row(issue(1))]);

  list.draw([row(issue(1)), row(issue(1))]);

  expect(shape(el)).toEqual(['1', '1']);
});

const avatarOf = (el: Element) =>
  el.querySelector<HTMLImageElement>('img.author-avatar');

// A new list, with its pictures asked for.
function drawnList(el: HTMLElement, part: IssuePart<LinkedPullRequest>) {
  const list = cells.issueList<LinkedPullRequest>(el);
  list.draw([part]);
  flushSync();
  return list;
}

function fail(img: HTMLImageElement | null) {
  expect(img).not.toBeNull();
  img?.dispatchEvent(new Event('error'));
}

// #5124: a refused picture is left alone for a while, then asked for once more.
test('a kept row asks for a failed avatar again once the wait is over', () => {
  const el = host();
  const it = issue(1, { avatar: 'https://example.com/failing.png' });
  const start = Date.now();
  const clock = vi.spyOn(Date, 'now').mockReturnValue(start);
  const list = drawnList(el, row(it));
  fail(avatarOf(el));

  list.draw([row(it)]);
  expect(avatarOf(el)).toBeNull();

  clock.mockReturnValue(start + 3 * FAILED_IMAGE_MS);
  list.draw([row({ ...it, title: 'Renamed' })]);

  expect(avatarOf(el)).not.toBeNull();
});

test('a kept row asks again when no draw fell inside the wait', () => {
  const el = host();
  const it = issue(1, { avatar: 'https://example.com/quiet.png' });
  const start = Date.now();
  const clock = vi.spyOn(Date, 'now').mockReturnValue(start);
  const list = drawnList(el, row(it));
  fail(avatarOf(el));

  clock.mockReturnValue(start + FAILED_IMAGE_MS + 1000);
  list.draw([row({ ...it, title: 'Renamed' })]);

  expect(avatarOf(el)).not.toBeNull();
});

test('a kept row keeps a loaded avatar, and swaps it for a new address', () => {
  const el = host();
  const it = issue(1, { avatar: 'https://example.com/loaded.png' });
  const list = drawnList(el, row(it));
  const picture = avatarOf(el);
  expect(picture).not.toBeNull();
  picture?.dispatchEvent(new Event('load'));

  list.draw([row({ ...it, title: 'Renamed' })]);

  expect(avatarOf(el)).toBe(picture);
  list.draw([row({ ...it, avatar: 'https://example.com/other.png' })]);
  expect(el.querySelectorAll('img.author-avatar')).toHaveLength(1);
  expect(avatarOf(el)?.src).toContain('other.png');
  expect(el.querySelector('.has-picture')).toBeNull();
});

// #5265: one fault elsewhere on the page must not empty the list.
test('an update elsewhere that throws leaves every row listed', async () => {
  const faults = new SvelteMap<string, boolean>();
  // Some other part of the page, which throws once told to update.
  const other = mount(ForgeBadge, {
    target: host(),
    props: {
      get forge() {
        if (faults.get('on')) throw new Error('a fault elsewhere');
        return 'github';
      },
    },
  });
  const el = host();
  const list = cells.issueList<LinkedPullRequest>(el);
  list.draw([row(issue(1))]);
  const reported: unknown[] = [];
  const catchIt = (event: ErrorEvent) => {
    event.preventDefault();
    reported.push(event.error);
  };
  window.addEventListener('error', catchIt);
  try {
    faults.set('on', true);

    expect(() => list.draw([row(issue(1)), row(issue(2))])).not.toThrow();

    expect(shape(el)).toEqual(['1', '2']);
    expect(reported).toHaveLength(1);
  } finally {
    window.removeEventListener('error', catchIt);
    await unmount(other);
  }
});

test('an issue row leads with the forge mark, named for a screen reader (#7860)', () => {
  registerForgeCapabilities([
    { forge: 'github', capabilities: { label: 'GitHub', brandMark: 'github' } },
  ]);
  const el = host();
  cells.issueList<LinkedPullRequest>(el).draw([row(issue(1))]);

  const mark = rowOf(el, 1).querySelector('.repo .forge-mark-cell');
  expect(mark?.querySelector('svg.forge-mark')).not.toBeNull();
  expect(mark?.querySelector('.sr-only')?.textContent).toBe('GitHub');
  expect(rowOf(el, 1).querySelector('.forge-badge')).toBeNull();
});

// A field the filters have settled is left off the row (#5857).
test('an issue row leaves off the fields the list has settled', () => {
  const el = host();
  const list = cells.issueList<LinkedPullRequest>(el);
  const base = row(issue(1));
  if (base.kind !== 'row') throw new Error('not a row');
  const none = {
    forge: false,
    repo: false,
    logo: false,
    author: false,
    milestone: false,
  };
  list.draw([{ ...base, row: { ...base.row, fields: none } }, row(issue(2))]);

  const [bare, full] = [...el.querySelectorAll('.row')];
  expect(bare.querySelector('.forge-badge, .repo-name, .repo-logo')).toBeNull();
  expect(bare.querySelector('.author-name, .author-link')).toBeNull();
  expect(bare.querySelector('.author')?.textContent).toBe('');
  expect(full.querySelector('.forge-badge')).not.toBeNull();
  expect(full.querySelector('.repo-name')).not.toBeNull();
  expect(full.querySelector('.author-name')).not.toBeNull();
});
