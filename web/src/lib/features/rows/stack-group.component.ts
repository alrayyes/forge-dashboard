import { unmount } from 'svelte';
import { afterEach, expect, test, vi } from 'vitest';
import { createRowCells } from './index.js';
import type { StackRow } from './list-layout.js';

vi.mock('svelte', async (original) => {
  const real = await original<typeof import('svelte')>();
  return { ...real, unmount: vi.fn(real.unmount) };
});

// A stack of pull requests in the list: a nested list with its members in
// order. The page builds each member's row; the stack puts it in its item.

type Pull = { forge: string; repo: string; number: number };

const all: ReturnType<typeof createRowCells>[] = [];

function member(
  number: number,
  over: Partial<StackRow<Pull>> = {},
): StackRow<Pull> {
  return {
    item: { forge: 'github', repo: 'demo-owner/demo-repo', number },
    matched: true,
    depth: 0,
    ...over,
  };
}

/** A row as the page builds one: only the cell the stack writes into. */
function build({ number }: Pull) {
  const row = document.createElement('div');
  row.className = 'row';
  row.dataset.number = String(number);
  const title = row.appendChild(document.createElement('div'));
  title.className = 'title-cell';
  title.textContent = `#${number}`;
  return row;
}

function setup() {
  const cells = createRowCells({
    ago: () => '',
    titleHover: { track: () => {}, prune: () => {} },
    prefetch: () => {},
  } as unknown as Parameters<typeof createRowCells>[0]);
  all.push(cells);
  const list = document.body.appendChild(document.createElement('div'));
  return { cells, list };
}

const numbers = (stack: Element) =>
  [...stack.querySelectorAll<HTMLElement>(':scope > li > .row')].map(
    (row) => row.dataset.number,
  );

afterEach(() => {
  for (const cells of all.splice(0)) cells.destroy();
  document.body.replaceChildren();
});

test('a stack is a list named by its size, with a row in each item', () => {
  const { cells, list } = setup();

  cells.drawStack(list, [member(1), member(2), member(3)], build);

  const stack = list.querySelector(':scope > ul.stack-group') as HTMLElement;
  expect(stack.getAttribute('aria-label')).toBe('Stack of 3 pull requests');
  expect([...stack.children].map((li) => li.className)).toEqual([
    'stack-member',
    'stack-member',
    'stack-member',
  ]);
  expect(numbers(stack)).toEqual(['1', '2', '3']);
  // The row is all there is in its item.
  for (const li of stack.children) {
    expect(li.children).toHaveLength(1);
    expect(li.textContent?.trim()).toBe(
      li.querySelector('.title-cell')?.textContent,
    );
  }
});

test('each item is indented by its depth', () => {
  const { cells, list } = setup();

  cells.drawStack(
    list,
    [member(1), member(2, { depth: 1 }), member(3, { depth: 2 })],
    build,
  );

  expect(
    [...list.querySelectorAll<HTMLElement>('li')].map((li) =>
      li.style.getPropertyValue('--stack-depth'),
    ),
  ).toEqual(['0', '1', '2']);
});

test('a member the filters left out is dimmed and says so', () => {
  const { cells, list } = setup();

  cells.drawStack(list, [member(1, { matched: false }), member(2)], build);

  const [left, kept] = list.querySelectorAll('.row');
  expect(left.classList.contains('stack-dim')).toBe(true);
  expect(left.querySelector('.title-cell > span.sr-only')?.textContent).toBe(
    "Doesn't match the filters.",
  );
  expect(kept.classList.contains('stack-dim')).toBe(false);
  expect(kept.querySelector('.sr-only')).toBeNull();
});

test('each stack goes after what the list holds and keeps its own rows', () => {
  const { cells, list } = setup();

  list.appendChild(document.createElement('article'));
  cells.drawStack(list, [member(1), member(2)], build);
  list.appendChild(document.createElement('article'));
  cells.drawStack(list, [member(3)], build);

  expect([...list.children].map((el) => el.localName)).toEqual([
    'article',
    'ul',
    'article',
    'ul',
  ]);
  const [first, second] = list.querySelectorAll('ul');
  expect(numbers(first)).toEqual(['1', '2']);
  expect(numbers(second)).toEqual(['3']);
});

test('a row the page replaces stays in its item', () => {
  const { cells, list } = setup();
  cells.drawStack(list, [member(1), member(2)], build);

  const other = build(member(9).item);
  list.querySelector('.row')?.replaceWith(other);

  expect(numbers(list.querySelector('ul') as Element)).toEqual(['9', '2']);
});

test('a list emptied and drawn again holds only the new stack', () => {
  const { cells, list } = setup();
  cells.drawStack(list, [member(1), member(2)], build);

  list.innerHTML = '';
  cells.prune();
  cells.drawStack(list, [member(3)], build);

  expect(list.querySelectorAll('ul')).toHaveLength(1);
  expect(numbers(list.querySelector('ul') as Element)).toEqual(['3']);
});

test('a stack that left the page is unmounted when the list is pruned', () => {
  vi.mocked(unmount).mockClear();
  const { cells, list } = setup();
  cells.drawStack(list, [member(1), member(2)], build);

  list.innerHTML = '';
  expect(unmount).not.toHaveBeenCalled();
  cells.prune();

  expect(unmount).toHaveBeenCalledTimes(1);
});

test('destroying the rows takes the stacks off the page', () => {
  const { cells, list } = setup();
  cells.drawStack(list, [member(1)], build);

  cells.destroy();

  expect(list.querySelector('ul')).toBeNull();
});
