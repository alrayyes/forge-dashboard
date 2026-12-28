import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { page } from 'vitest/browser';
import { createRowCells } from './index.js';
import { type Part, pullRow } from './pull-row-fixture.js';

// A stack and a group of one update in several repositories are each drawn in
// a box, header and rows together, so the row below isn't read as part of it
// (#8935). Laid out by the app's own stylesheet.

type Stack = Extract<Part, { kind: 'stack' }>;
type Group = Extract<Part, { kind: 'same-title' }>;

const all: ReturnType<typeof createRowCells>[] = [];

const row = (number: number, repo = 'example-org/shop-api', title?: string) => {
  const built = pullRow(number, {
    ...(title ? { title } : {}),
    mergeAction: { kind: 'open', id: `merge-${number}`, press: () => {} },
  });
  Object.assign(built.row.item, {
    repo,
    ci: 'success',
    headSha: `sha-${number}`,
  });
  built.row.rowKey = `github/${repo}#${number}`;
  return built;
};

const stack = (matched: boolean, ...numbers: number[]): Stack => ({
  kind: 'stack',
  members: numbers.map((number, i) => {
    const built = row(number);
    Object.assign(built.row.item, {
      baseBranch: i === 0 ? 'main' : `step-${i}`,
      stack: {
        position: i + 1,
        size: numbers.length,
        id: `s${numbers[0]}`,
        members: numbers,
        state: 'success',
      },
    });
    return { ...built, matched: matched || i === 0 };
  }),
});

const sameTitle = (): Group => ({
  kind: 'same-title',
  members: [
    'example-org/shop-api',
    'example-organisation/a-repository-with-a-long-name',
  ].map((repo, i) => ({
    ...row(201 + i, repo, 'chore(deps): update example-lib to v2.1.0'),
    matched: true,
  })),
});

async function draw(width: number, ...parts: Part[]) {
  await page.viewport(width, 900);
  const cells = createRowCells({
    ago: () => '',
    titleHover: { track: () => {}, prune: () => {} },
    prefetch: () => {},
  } as unknown as Parameters<typeof createRowCells>[0]);
  all.push(cells);
  const region = document.body.appendChild(document.createElement('div'));
  region.className = 'list-region';
  const list = region
    .appendChild(document.createElement('div'))
    .appendChild(document.createElement('div'));
  list.id = 'pr-rows';
  cells
    .pullList<never>(list)
    .draw(parts, { oneLine: width >= 1280, phone: width <= 760 });
  return list;
}

const one = (root: ParentNode, selector: string) => {
  const found = root.querySelector<HTMLElement>(selector);
  if (!found) throw new Error(`no ${selector}`);
  return found;
};

const token = (name: string) => {
  const probe = document.body.appendChild(document.createElement('div'));
  probe.style.color = `var(${name})`;
  const { color } = getComputedStyle(probe);
  probe.remove();
  return color;
};

const box = (el: Element) => el.getBoundingClientRect();

beforeEach(() => {
  document.body.style.margin = '0';
});

afterEach(() => {
  for (const cells of all.splice(0)) cells.destroy();
  document.body.replaceChildren();
  document.body.style.margin = '';
});

describe.each([
  ['stack', () => stack(true, 1, 2)],
  ['same-title group', sameTitle],
])('a %s', (_, part) => {
  test('is a box around its header and rows, and the next row is outside', async () => {
    const list = await draw(1280, part(), pullRow(7));
    const group = one(list, ':scope > .stack-group');
    const style = getComputedStyle(group);

    expect(style.borderTopWidth).toBe('1px');
    expect(style.borderTopColor).toBe(token('--border-strong'));
    expect(style.borderBottomColor).toBe(token('--border-strong'));
    expect(style.borderLeftWidth).toBe('4px');
    expect(style.borderLeftColor).toBe(token('--accent'));
    expect(style.borderRadius).toBe('8px');
    expect(style.backgroundColor).toBe(token('--surface-sunken'));
    expect(box(group).left - box(list).left).toBe(3);
    expect(box(list).right - box(group).right).toBe(3);

    const single = one(list, ':scope > .row');
    expect(box(single).top - box(group).bottom).toBe(9);
    expect(box(single).left).toBe(box(list).left);
  });

  test('has a line under its header and between its members', async () => {
    const list = await draw(1280, part());

    expect(getComputedStyle(one(list, '.stack-head')).borderBottomWidth).toBe(
      '1px',
    );
    const rows = [...list.querySelectorAll('.stack-member > .row')];
    expect(rows.map((r) => getComputedStyle(r).borderBottomWidth)).toEqual([
      '1px',
      '0px',
    ]);
  });

  test('rounds the last row to fit inside the corners of the box', async () => {
    const list = await draw(1280, part());
    const last = one(list, '.stack-member:last-child > .row');
    const style = getComputedStyle(last);

    // The box's 8px corner less its 4px bar across, less its 1px edge down.
    expect(style.borderBottomLeftRadius).toBe('4px 7px');
    expect(style.borderBottomRightRadius).toBe('7px');
  });

  test("stands each row's status bar clear of the box's own", async () => {
    const list = await draw(1280, part());

    for (const member of list.querySelectorAll('.stack-member > .row')) {
      const rail = one(member, ':scope > .state-rail');
      expect(box(rail).left - box(member).left).toBe(3);
      expect(box(rail).top - box(member).top).toBe(6);
      // The line under a row is outside the box the bar is placed in.
      const line = Number.parseFloat(
        getComputedStyle(member).borderBottomWidth,
      );
      expect(box(member).bottom - line - box(rail).bottom).toBe(6);
      expect(getComputedStyle(member).borderLeftWidth).toBe('0px');
    }
  });

  for (const width of [390, 768, 1024, 1280]) {
    test(`keeps the logo, Merge and the arrow in the column of a single row at ${width}px`, async () => {
      const list = await draw(width, part(), {
        ...row(7),
        kind: 'row',
      } as Part);
      const inside = one(list, '.stack-member > .row');
      const outside = one(list, ':scope > .row');

      for (const selector of ['.forge-mark-cell', '.go']) {
        expect(box(one(inside, selector)).left, selector).toBeCloseTo(
          box(one(outside, selector)).left,
          0,
        );
      }
      expect(box(one(inside, '#merge-1, #merge-201')).left).toBeCloseTo(
        box(one(outside, '#merge-7')).left,
        0,
      );
      expect(list.scrollWidth).toBeLessThanOrEqual(list.clientWidth);
    });
  }
});

test('a member marked by a live update keeps its columns and its bar', async () => {
  const list = await draw(1280, stack(true, 1, 2));
  const member = one(list, '.stack-member > .row');
  const places = () =>
    ['.forge-mark-cell', ':scope > .state-rail'].map(
      (selector) => box(one(member, selector)).left,
    );
  const before = places();

  member.setAttribute('data-cue-row', '');

  expect(places()).toEqual(before);
});

test('two groups in a row are 18px apart', async () => {
  for (const width of [390, 1280]) {
    const list = await draw(width, stack(true, 1, 2), stack(true, 5, 6));
    const [first, second] = list.querySelectorAll('.stack-group');
    expect(box(second).top - box(first).bottom).toBe(18);
    list.closest('.list-region')?.remove();
  }
});

test('a dimmed member has a divider-coloured status bar', async () => {
  const list = await draw(1280, stack(false, 1, 2));
  const rail = one(list, '.row.stack-dim > .state-rail');

  expect(getComputedStyle(rail).borderLeftColor).toBe(token('--border-strong'));
});

test('a same-title group cuts no repository name', async () => {
  for (const width of [390, 768, 1280]) {
    const list = await draw(width, sameTitle());
    for (const name of list.querySelectorAll<HTMLElement>('.repo-name')) {
      expect(name.scrollWidth, name.textContent ?? '').toBeLessThanOrEqual(
        name.clientWidth,
      );
    }
    list.closest('.list-region')?.remove();
  }
});
