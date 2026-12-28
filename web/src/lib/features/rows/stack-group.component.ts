import { unmount } from 'svelte';
import { afterEach, expect, test, vi } from 'vitest';
import { createRowCells } from './index.js';
import { type Part, pullRow } from './pull-row-fixture.js';

vi.mock('svelte', async (original) => {
  const real = await original<typeof import('svelte')>();
  return { ...real, unmount: vi.fn(real.unmount) };
});

// A stack of pull requests in the list: one group with a header saying what
// the stack is, and its members as numbered steps, each member's row in its
// item (#5879).

type Stack = Extract<Part, { kind: 'stack' }>;
type Member = Stack['members'][number];

const all: ReturnType<typeof createRowCells>[] = [];

const checks = {
  passed: 1,
  running: 1,
  waiting: 0,
  failed: 0,
  notStarted: 0,
  held: 0,
  cancelled: 0,
  queued: 0,
};

const member = (
  number: number,
  over: Partial<Pick<Member, 'matched'>> = {},
  server: { total?: number; merged?: number } = {},
): Member => {
  const row = pullRow(number);
  Object.assign(row.row.item, {
    baseBranch: number === 1 || number === 5 ? 'main' : `step-${number - 1}`,
    ci: 'pending',
    checks,
    stack: {
      position: number,
      size: 3,
      id: 's',
      members: [],
      state: 'pending',
      checks: { ...checks, passed: 3, running: 3 },
      ...server,
    },
  });
  return { ...row, matched: true, ...over };
};

// What the server says of a stack holding just these rows.
const stack = (...members: Member[]): Part => {
  for (const [i, { row }] of members.entries()) {
    Object.assign((row.item as { stack?: object }).stack ?? {}, {
      position: i + 1,
      size: members.length,
    });
  }
  return { kind: 'stack', members };
};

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
  [...stack.querySelectorAll<HTMLElement>(':scope > ol > li > .row')].map(
    (row) => row.dataset.prKey?.split('#')[1],
  );

const summary = (group: Element) =>
  group
    .querySelector('.stack-summary')
    ?.textContent?.replace(/\s+/g, ' ')
    .trim();

afterEach(() => {
  for (const cells of all.splice(0)) cells.destroy();
  document.body.replaceChildren();
});

test('a stack is a group named by its header, with its rows as steps', () => {
  const { list, draw } = setup();

  draw(stack(member(1), member(2), member(3)));

  const group = list.querySelector(':scope > div.stack-group') as HTMLElement;
  expect(group.getAttribute('role')).toBe('group');
  const named = document.getElementById(
    group.getAttribute('aria-labelledby') ?? '',
  );
  expect(named?.classList).toContain('stack-summary');
  expect(summary(group)).toBe(
    'Stack of 3 demo-owner/demo-repo · base main · 3 open',
  );
  const steps = group.querySelector(':scope > ol') as HTMLElement;
  expect(steps.getAttribute('aria-label')).toBe(
    'Stack of 3 pull requests, from #1',
  );
  expect(numbers(group)).toEqual(['1', '2', '3']);
  // The row is all there is in its item.
  for (const li of steps.children) {
    expect(li.children).toHaveLength(1);
    expect(li.firstElementChild?.classList).toContain('row');
  }
});

test('the header draws one state and the summed count for the stack', () => {
  const { list, draw } = setup();

  draw(stack(member(1), member(2), member(3)));

  const pills = list.querySelectorAll('.stack-head .ci-pill');
  expect(pills).toHaveLength(1);
  expect(pills[0].querySelector('.ci-word')?.textContent?.trim()).toBe(
    'Running',
  );
  expect(pills[0].textContent).toContain('3/6');
  // Each row keeps its own pill.
  expect(list.querySelectorAll('.row .ci-pill')).toHaveLength(3);
});

test('the header says how many merged, and how many the filters hide', () => {
  const { list, draw } = setup();
  const server = { total: 4, merged: 1 };

  draw(
    stack(
      member(1, {}, server),
      member(2, { matched: false }, server),
      member(3, {}, server),
    ),
  );

  expect(summary(list.querySelector('.stack-group') as Element)).toBe(
    'Stack of 4 demo-owner/demo-repo · base main · 2 open · 1 of 4 merged · 1 hidden by filters',
  );
});

test('the header has one button that explains a stack of two without counting to three', async () => {
  const { list, draw } = setup();
  draw(stack(member(1), member(2)));

  const buttons = list.querySelectorAll<HTMLButtonElement>(
    '.stack-head button.info-button',
  );
  expect(buttons).toHaveLength(1);
  expect(buttons[0].getAttribute('aria-label')).toBe('About this stack');
  const text = () =>
    list.querySelector('.stack-head .info-text')?.textContent?.trim();
  expect(text()).toBe('');

  buttons[0].click();

  await vi.waitFor(() => expect(text()).not.toBe(''));
  expect(text()?.replace(/\s+/g, ' ')).toBe(
    "These pull requests build on each other. Each one's branch starts from the one above it, so they merge in number order, step 1 first. Only the next step can be merged. Once it lands, the one below moves onto main and becomes the next step.",
  );
});

test('each row says which step it is where the repository name was', () => {
  const { list, draw } = setup();

  draw(pullRow(7), stack(member(1), member(2)));

  const [single, ...stacked] = list.querySelectorAll('.row');
  expect(single.querySelector('.stack-step')).toBeNull();
  expect(single.querySelector('.repo-name')?.classList).not.toContain(
    'sr-only',
  );
  for (const [i, row] of stacked.entries()) {
    const step = row.querySelector('.repo .stack-step') as HTMLElement;
    expect(step.querySelector('[aria-hidden="true"]')?.textContent).toBe(
      String(i + 1),
    );
    expect(step.querySelector('.sr-only')?.textContent).toBe(
      `Step ${i + 1} of 2`,
    );
    // The header names the repository; a screen reader still hears it here.
    expect(row.querySelector('.repo-name')?.classList).toContain('sr-only');
  }
});

test('no stacked chip and no list of members is drawn on a row', () => {
  const { list, draw } = setup();

  draw(stack(member(1), member(2)));

  expect(
    list.querySelector('.stack-chip, .stack-band, .stack-info'),
  ).toBeNull();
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

  draw(pullRow(7), stack(member(1), member(2)), pullRow(8), stack(member(5)));

  expect([...list.children].map((el) => el.className.split(' ')[0])).toEqual([
    'row',
    'stack-group',
    'row',
    'stack-group',
  ]);
  const [first, second] = list.querySelectorAll('.stack-group');
  expect(numbers(first)).toEqual(['1', '2']);
  expect(numbers(second)).toEqual(['5']);
  expect(summary(second)).toContain('Stack of 1');
});

test('a list drawn again with another stack holds only that one', () => {
  const { list, draw } = setup();
  draw(stack(member(1), member(2)));

  draw(stack(member(3)));

  const stacks = list.querySelectorAll('.stack-group');
  expect(stacks).toHaveLength(1);
  expect(numbers(stacks[0])).toEqual(['3']);
});

test('destroying the rows takes the stacks off the page', () => {
  const { cells, list, draw } = setup();
  draw(stack(member(1)));
  vi.mocked(unmount).mockClear();

  cells.destroy();

  expect(unmount).toHaveBeenCalledTimes(1);
  expect(list.querySelector('ol')).toBeNull();
});
