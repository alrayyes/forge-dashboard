import { unmount } from 'svelte';
import { afterEach, expect, test, vi } from 'vitest';
import { createRowCells } from './index.js';
import { type Part, pullRow } from './pull-row-fixture.js';

vi.mock('svelte', async (original) => {
  const real = await original<typeof import('svelte')>();
  return { ...real, unmount: vi.fn(real.unmount) };
});

// A stack of pull requests in the list: a nested list with its members in
// order, each member's row in its item.

type Stack = Extract<Part, { kind: 'stack' }>;
type Member = Stack['members'][number];

const all: ReturnType<typeof createRowCells>[] = [];

const member = (
  number: number,
  over: Partial<Pick<Member, 'matched' | 'depth'>> = {},
): Member => ({ ...pullRow(number), matched: true, depth: 0, ...over });

const stack = (...members: Member[]): Part => ({ kind: 'stack', members });

function setup() {
  const cells = createRowCells({
    ago: () => '',
    titleHover: { track: () => {}, prune: () => {} },
    prefetch: () => {},
  } as unknown as Parameters<typeof createRowCells>[0]);
  all.push(cells);
  const list = document.body.appendChild(document.createElement('div'));
  const pulls = cells.pullList<never>(list);
  const draw = (...parts: Part[]) =>
    pulls.draw(parts, { oneLine: false, phone: false });
  return { cells, list, draw };
}

const numbers = (stack: Element) =>
  [...stack.querySelectorAll<HTMLElement>(':scope > li > .row')].map(
    (row) => row.dataset.prKey?.split('#')[1],
  );

afterEach(() => {
  for (const cells of all.splice(0)) cells.destroy();
  document.body.replaceChildren();
});

test('a stack is a list named by its size, with a row in each item', () => {
  const { list, draw } = setup();

  draw(stack(member(1), member(2), member(3)));

  const drawn = list.querySelector(':scope > ul.stack-group') as HTMLElement;
  expect(drawn.getAttribute('aria-label')).toBe(
    'Stack of 3 pull requests, from #1',
  );
  expect([...drawn.children].map((li) => li.className)).toEqual([
    'stack-label',
    'stack-member',
    'stack-member',
    'stack-member',
  ]);
  expect(numbers(drawn)).toEqual(['1', '2', '3']);
  // The row is all there is in its item.
  for (const li of drawn.querySelectorAll('.stack-member')) {
    expect(li.children).toHaveLength(1);
    expect(li.firstElementChild?.classList).toContain('row');
    expect(li.textContent).toBe(li.firstElementChild?.textContent);
  }
});

test('each item is indented by its depth', () => {
  const { list, draw } = setup();

  draw(stack(member(1), member(2, { depth: 1 }), member(3, { depth: 2 })));

  expect(
    [...list.querySelectorAll<HTMLElement>('li.stack-member')].map((li) =>
      li.style.getPropertyValue('--stack-depth'),
    ),
  ).toEqual(['0', '1', '2']);
});

test('a member the filters left out is dimmed and says so', () => {
  const { list, draw } = setup();

  draw(stack(member(1, { matched: false }), member(2)));

  const [left, kept] = list.querySelectorAll('.row');
  expect(left.classList.contains('stack-dim')).toBe(true);
  expect(
    left.querySelector('.title-cell > span.sr-only:last-child')?.textContent,
  ).toBe("Doesn't match the filters.");
  expect(kept.classList.contains('stack-dim')).toBe(false);
  expect(kept.textContent).not.toContain("Doesn't match");
});

test('each stack goes in its place and keeps its own rows', () => {
  const { list, draw } = setup();

  draw(pullRow(7), stack(member(1), member(2)), pullRow(8), stack(member(3)));

  expect([...list.children].map((el) => el.localName)).toEqual([
    'div',
    'ul',
    'div',
    'ul',
  ]);
  const [first, second] = list.querySelectorAll('ul.stack-group');
  expect(numbers(first)).toEqual(['1', '2']);
  expect(numbers(second)).toEqual(['3']);
});

test('a list drawn again with another stack holds only that one', () => {
  const { list, draw } = setup();
  draw(stack(member(1), member(2)));

  draw(stack(member(3)));

  const stacks = list.querySelectorAll('ul.stack-group');
  expect(stacks).toHaveLength(1);
  expect(numbers(stacks[0])).toEqual(['3']);
});

test('destroying the rows takes the stacks off the page', () => {
  const { cells, list, draw } = setup();
  draw(stack(member(1)));
  vi.mocked(unmount).mockClear();

  cells.destroy();

  expect(unmount).toHaveBeenCalledTimes(1);
  expect(list.querySelector('ul')).toBeNull();
});

test('two stacks listed one after the other are each named by their bottom pull request', () => {
  const { list, draw } = setup();

  draw(stack(member(1), member(2)), stack(member(5), member(6)));

  expect(
    [...list.querySelectorAll('ul.stack-group')].map((ul) =>
      ul.getAttribute('aria-label'),
    ),
  ).toEqual([
    'Stack of 2 pull requests, from #1',
    'Stack of 2 pull requests, from #5',
  ]);
});

test('the group opens with a visible "Stack of N" label that is not read twice', () => {
  const { list, draw } = setup();

  draw(stack(member(1), member(2)), stack(member(5), member(6), member(7)));

  const labels = [...list.querySelectorAll('ul.stack-group > .stack-label')];
  expect(labels.map((l) => l.textContent)).toEqual([
    'Stack of 2',
    'Stack of 3',
  ]);
  // The list's own name says it for a screen reader, so the label is hidden.
  for (const label of labels) {
    expect(label.getAttribute('aria-hidden')).toBe('true');
  }
  expect(
    [...list.querySelectorAll('ul.stack-group')].map(
      (ul) => ul.firstElementChild?.className,
    ),
  ).toEqual(['stack-label', 'stack-label']);
});
