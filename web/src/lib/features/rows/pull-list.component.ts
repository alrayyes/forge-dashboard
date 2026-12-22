import { flushSync } from 'svelte';
import { afterEach, expect, test, vi } from 'vitest';
import { createTitleHover } from '#lib/title-hover.js';
import { createRowCells } from './index.js';
import {
  type One,
  opened,
  type Part,
  pullRow as row,
} from './pull-row-fixture.js';

// The pull request list is one keyed list: a draw with new data keeps the
// elements of the rows that stay, and what the reader has focus on with them.
// A kept row does everything a rebuilt one did.

let now = 'at';
const cells = createRowCells({
  ago: (iso) => `${now} ${iso.slice(8, 10)}`,
  titleHover: createTitleHover(),
  prefetch: { enter: () => {}, leave: () => {} },
});

const REPO = 'demo-owner/demo-repo';

const wide = { oneLine: false, phone: false };
const oneLine = { oneLine: true, phone: false };
const phone = { oneLine: false, phone: true };

const node = (name: string) => {
  const el = document.createElement('div');
  el.className = name;
  return el;
};

const status = {
  id: 'status-area-x',
  message: 'Behind the base branch.',
  next: 'Update the branch.',
  fix: true,
  stacked: false,
  earlier: null,
};

const stackOf = (number: number) => ({
  item: { number, stack: { position: 2, size: 2 }, stackedOn: { number: 1 } },
  listId: `stack-members-${number}`,
  members: [
    { number: 1, title: 'Bottom' },
    { number, title: 'Top' },
  ],
});

type Layout = { oneLine: boolean; phone: boolean };

const stacked = (...rows: One[]): Part => ({
  kind: 'stack',
  members: rows.map(({ row, built, drawn }, depth) => ({
    row,
    built,
    drawn,
    depth,
    matched: true,
  })),
});

const heading = (count: number): Part => ({
  kind: 'heading',
  heading: {
    group: { forge: 'github', repo: REPO, name: REPO, count },
    by: 'repo',
    info: undefined,
    pulls: true,
  },
});

function setup() {
  const el = document.createElement('div');
  document.body.appendChild(el);
  const list = cells.pullList<never>(el);
  const draw = (parts: Part[], layout: Layout = wide) =>
    list.draw(parts, layout);
  return { el, draw };
}

const rowOf = (el: Element, n: number) =>
  el.querySelector<HTMLElement>(`.row[data-pr-key$="#${n}"]`) as HTMLElement;
const one = (el: Element, selector: string) =>
  el.querySelector<HTMLElement>(selector) as HTMLElement;
const classes = (el: Element) => [...el.children].map((c) => c.className);

afterEach(() => {
  now = 'at';
  opened.length = 0;
  cells.destroy();
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

test('headings, rows and stacks are the children of the list, in order', () => {
  const { el, draw } = setup();

  draw([heading(3), row(5), stacked(row(1), row(2))]);

  expect([...el.children].map((c) => c.tagName)).toEqual(['H3', 'DIV', 'UL']);
  expect(
    [...el.querySelectorAll<HTMLElement>('ul > li > .row')].map(
      (r) => r.dataset.prKey?.split('#')[1],
    ),
  ).toEqual(['1', '2']);
});

test('a row that stays keeps its element and focus, and says the new data', () => {
  const { el, draw } = setup();
  draw([row(1), stacked(row(2), row(3))]);
  const [alone, member] = [rowOf(el, 1), rowOf(el, 3)];
  const title = one(member, 'button.title');
  title.focus();
  now = 'later';

  draw([row(1), stacked(row(2), row(3, { title: 'Changed' }))]);

  expect(rowOf(el, 1)).toBe(alone);
  expect(rowOf(el, 3)).toBe(member);
  expect(document.activeElement).toBe(title);
  expect(member.textContent).toContain('Changed');
  expect(alone.textContent).toContain('later 02');
});

// Moving a row takes the focus off what is in it, so each row is moved with
// the focus on it in turn.
for (const [what, find] of [
  ['title button', (row: HTMLElement) => one(row, 'button.title')],
  ['link', (row: HTMLElement) => one(row, 'a[href]')],
  [
    'row element itself',
    (row: HTMLElement) => {
      row.tabIndex = -1;
      return row;
    },
  ],
] as const)
  test(`focus on a ${what} stays there when the rows swap places`, () => {
    const { el, draw } = setup();
    draw([row(1), row(2), row(3)]);
    for (const n of [1, 2, 3]) {
      const held = find(rowOf(el, n));
      held.focus();

      draw([row(3), row(2), row(1)]);
      expect(document.activeElement).toBe(held);
      draw([row(1), row(2), row(3)]);
      expect(document.activeElement).toBe(held);
    }
  });

for (const [what, find] of [
  ['title button', (row: HTMLElement) => one(row, 'button.title')],
  ['link', (row: HTMLElement) => one(row, 'a[href]')],
  [
    'row element itself',
    (row: HTMLElement) => {
      row.tabIndex = -1;
      return row;
    },
  ],
] as const)
  test(`focus follows a ${what} into a row drawn anew in a stack`, () => {
    const { el, draw } = setup();
    // A row is focusable only once something makes it so, again on the new one.
    const focusable = (n: number): One => ({
      ...row(n),
      drawn: ({ row }) => {
        row.tabIndex = -1;
      },
    });
    draw([focusable(1), focusable(2)]);
    const held = find(rowOf(el, 2));
    held.focus();

    draw([stacked(focusable(1), focusable(2))]);

    const now = find(rowOf(el, 2));
    expect(now).not.toBe(held);
    expect(document.activeElement).toBe(now);
  });

test('focus on the stack chip survives a redraw that moves it', () => {
  const { el, draw } = setup();
  draw([row(2, { stack: stackOf(2) })], wide);
  const chip = one(el, '.stack-chip');
  chip.focus();

  draw([row(2, { stack: stackOf(2) })], phone);
  expect(document.activeElement).toBe(chip);
  draw([row(2, { stack: stackOf(2) })], wide);
  expect(document.activeElement).toBe(chip);
});

test('focus the board moves while it draws is left where it put it', () => {
  const { el, draw } = setup();
  const other = document.createElement('button');
  document.body.appendChild(other);
  draw([row(1), row(2)]);
  one(rowOf(el, 2), 'button.title').focus();

  draw([row(2), row(1, { drawn: () => other.focus() })]);

  expect(document.activeElement).toBe(other);
});

// A row that leaves takes the focus with it, so it goes to the title of the
// row that took its place (#5604).
test('focus on a row that left goes to the title of the row after it', () => {
  const { el, draw } = setup();
  draw([row(1), row(2), row(3)]);
  one(rowOf(el, 2), 'button.title').focus();

  draw([row(1), row(3)]);

  expect(document.activeElement).toBe(one(rowOf(el, 3), 'button.title'));
});

test('focus on the last row that left goes to the title of the row before it', () => {
  const { el, draw } = setup();
  draw([row(1), row(2)]);
  one(rowOf(el, 2), 'button.title').focus();

  draw([row(1)]);

  expect(document.activeElement).toBe(one(rowOf(el, 1), 'button.title'));
});

test('focus on the only row that left goes to the named list', () => {
  const { el, draw } = setup();
  draw([row(1)]);
  one(rowOf(el, 1), 'button.title').focus();

  draw([]);

  expect(document.activeElement).toBe(el);
  expect(el.tabIndex).toBe(-1);
  expect(el.getAttribute('role')).toBe('group');
  expect(el.getAttribute('aria-label')).toBe('Pull requests');
});

test('focus outside the list stays put when a row leaves', () => {
  const { draw } = setup();
  const other = document.createElement('button');
  document.body.appendChild(other);
  draw([row(1), row(2)]);
  other.focus();

  draw([row(1)]);

  expect(document.activeElement).toBe(other);
});

test('what the board built last time makes way for what it built now', () => {
  const { el, draw } = setup();
  const built = (n: number) => ({
    wait: node(`wait-${n}`),
    actions: [node(`action-${n}`)],
    fix: node(`fix-${n}`),
  });
  draw([row(1, { status, built: built(1) })]);
  // What lands in the slot later, beside the board's chip.
  one(el, '.wait-slot').appendChild(node('late-chip'));

  draw([row(1, { status, built: built(2) })]);

  expect(classes(one(el, '.wait-slot'))).toEqual(['wait-2']);
  expect(classes(one(el, '.row-action-bar'))).toEqual(['action-2']);
  expect(classes(one(el, '.status-area-fix'))).toEqual(['fix-2']);
  expect(el.querySelector('[class$="-1"]')).toBeNull();

  draw([row(1)]);

  expect(el.querySelector('.row-action-bar')).toBeNull();
  expect(el.querySelector('[class$="-2"]')).toBeNull();
});

test('a kept CI pill opens what the last draw said', () => {
  const { el, draw } = setup();
  draw([row(1, { title: 'Old' })]);
  const pill = one(el, '.ci-slot > .ci-pill');

  draw([row(1, { title: 'New' })]);
  pill.click();

  expect(one(el, '.ci-slot > .ci-pill')).toBe(pill);
  expect(opened).toEqual(['pipeline New']);
});

test('a stack block that leaves a phone card leaves nothing behind', () => {
  const { el, draw } = setup();
  draw([row(2, { stack: stackOf(2) })], phone);
  expect(el.querySelector('.title-cell > .stack-info')).not.toBeNull();

  draw([row(2)], phone);

  expect(el.querySelector('.stack-info')).toBeNull();
  expect(el.querySelector('.stack-band')).toBeNull();

  draw([row(2, { stack: stackOf(2) })], phone);

  expect(el.querySelectorAll('.stack-info')).toHaveLength(1);
  expect(el.querySelector('.title-cell > .stack-info')).not.toBeNull();
});

test('a kept row moves its nodes as the layout and its status say', () => {
  const { el, draw } = setup();
  const stackedReason = { ...status, stacked: true };
  draw([row(2, { stack: stackOf(2) })], oneLine);
  const kept = rowOf(el, 2);

  draw([row(2, { stack: stackOf(2), status })], oneLine);

  expect(el.querySelectorAll('.status-area')).toHaveLength(1);
  expect(kept.querySelector('.title-cell > .status-area')).not.toBeNull();

  draw([row(2, { stack: stackOf(2), status: stackedReason })], wide);

  expect(kept.querySelectorAll('.status-area')).toHaveLength(1);
  expect(
    kept.querySelector(':scope > .stack-band > .status-area'),
  ).not.toBeNull();

  draw([row(2, { stack: stackOf(2), status })], wide);

  expect(kept.querySelector('.status-cell > .status-area')).not.toBeNull();
  expect(kept.querySelectorAll(':scope > .stack-band')).toHaveLength(1);
  expect(kept.querySelectorAll('.attr-cluster')).toHaveLength(1);
  expect(kept.querySelector('.state-group > .attr-cluster')).not.toBeNull();

  draw([row(2)], oneLine);

  expect(el.querySelector('.status-area, .stack-info')).toBeNull();
});

test('a resize moves the nodes of a row that was drawn twice', () => {
  const { el, draw } = setup();
  draw([row(2, { stack: stackOf(2), status })], phone);
  draw([row(2, { stack: stackOf(2), status })], phone);

  cells.placeNotes(rowOf(el, 2), wide);

  expect(el.querySelector('.stack-band > .stack-info')).not.toBeNull();
  expect(el.querySelector('.status-cell > .status-area')).not.toBeNull();
});

test('a redraw closes the stack members again', () => {
  const { el, draw } = setup();
  draw([row(2, { stack: stackOf(2) })]);
  one(el, '.stack-chip').click();
  flushSync();
  expect(one(el, '.stack-members').hidden).toBe(false);

  draw([row(2, { stack: stackOf(2) })]);

  expect(one(el, '.stack-members').hidden).toBe(true);
  expect(one(el, '.stack-chip').getAttribute('aria-expanded')).toBe('false');
});

test('a member is dimmed, and says why once, only while filtered out', () => {
  const { el, draw } = setup();
  const filtered = (matched: boolean): Part => ({
    kind: 'stack',
    members: [{ ...row(1), depth: 0, matched }],
  });
  const said = () =>
    rowOf(el, 1).textContent?.split("Doesn't match the filters.").length;

  draw([filtered(false)]);
  draw([filtered(false)]);

  expect(rowOf(el, 1).classList).toContain('stack-dim');
  expect(said()).toBe(2);

  draw([filtered(true)]);

  expect(rowOf(el, 1).classList).not.toContain('stack-dim');
  expect(said()).toBe(1);
});

test('a kept element forgets a focus slot it was lent', () => {
  const { el, draw } = setup();
  draw([row(1)]);
  one(el, 'button.title').dataset.focusSlot = 'cancel-auto-merge';

  draw([row(1)]);

  expect(el.querySelector('[data-focus-slot]')).toBeNull();
});

test('the board is handed each row it drew, every time', () => {
  const { el, draw } = setup();
  const handed: string[] = [];
  const drawn =
    (name: string): One['drawn'] =>
    ({ row, titleCell, statusCell }) => {
      expect(titleCell.parentElement).toBe(row);
      expect(row.contains(statusCell)).toBe(true);
      handed.push(`${name} ${row.dataset.prKey?.split('#')[1]}`);
    };

  draw([row(1, { drawn: drawn('first') })]);
  draw([row(1, { drawn: drawn('again') }), row(1, { drawn: drawn('twin') })]);

  expect(handed).toEqual(['first 1', 'again 1', 'twin 1']);
  expect(el.querySelectorAll('.row')).toHaveLength(2);
});

// A field the filters have settled is left off every row, a stack's too (#5857).
test('rows in a stack leave off the fields the list has settled', () => {
  const none = {
    forge: false,
    repo: false,
    logo: false,
    author: false,
    milestone: false,
  };
  const { el, draw } = setup();
  draw([
    row(1, { fields: none }),
    stacked(row(2, { fields: none }), row(3, { fields: none })),
  ]);

  for (const n of [1, 2, 3]) {
    const r = rowOf(el, n);
    expect(r.querySelector('.forge-badge, .repo-name, .repo-logo')).toBeNull();
    expect(r.querySelector('.author-name, .author-link')).toBeNull();
    // The cells stay, so the row's grid holds.
    expect(r.querySelector('.repo')).not.toBeNull();
    expect(r.querySelector('.author')?.textContent).toBe('');
    expect(r.querySelector('.activity-when time')).not.toBeNull();
  }
});

test('a row and a heading with no fields given draw them all', () => {
  const { el, draw } = setup();
  draw([heading(1), row(1)]);

  expect(one(el, '.group-heading .forge-badge')).not.toBeNull();
  expect(one(el, '.group-heading .group-name').textContent).toBe(REPO);

  const r = rowOf(el, 1);
  expect(r.querySelector('.forge-badge')).not.toBeNull();
  expect(r.querySelector('.repo-name')).not.toBeNull();
  expect(r.querySelector('.author-name')).not.toBeNull();
});

// The auto-merge toggle stays first in the bar (#6429), and a live Merge is
// the row's solid button and stands last (#5886).
test("the board's controls go after the toggle and before a solid Merge", () => {
  const { el, draw } = setup();
  draw([
    row(1, {
      autoMerge: { on: false, busy: false, press: () => {} },
      mergeAction: { kind: 'open', id: 'merge-1', press: () => {} },
      built: { leading: [node('lead')], actions: [node('action')] },
    }),
  ]);

  const names = classes(one(el, '.row-action-bar'));

  expect(names[0]).toContain('row-action-toggle');
  expect(names.slice(1, 3)).toEqual(['lead', 'action']);
  expect(names).toHaveLength(4);
});

test('with no toggle or solid Merge, leading goes first and actions last', () => {
  const { el, draw } = setup();
  draw([
    row(1, {
      close: { kind: 'open', id: 'close-1', press: () => {} },
      built: { leading: [node('lead')], actions: [node('action')] },
    }),
  ]);

  const names = classes(one(el, '.row-action-bar'));

  expect(names).toHaveLength(3);
  expect(names[0]).toBe('lead');
  expect(names[2]).toBe('action');
});

test('a CI pill with nothing to open opens nothing', () => {
  const { el, draw } = setup();
  const said = row(1);
  draw([
    {
      ...said,
      row: { ...said.row, ci: { ...said.row.ci, onopen: undefined } },
    },
  ]);

  one(el, '.ci-slot > .ci-pill').click();

  expect(opened).toEqual([]);
});
