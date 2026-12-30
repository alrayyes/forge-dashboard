import axe from 'axe-core';
import { afterEach, expect, test, vi } from 'vitest';
import type { PullRequestItem } from '#lib/data/wire.js';
import { pullCiPill } from '#lib/pull-ci-pill.js';
import { createRowCells } from './index.js';
import { type Part, pullRow } from './pull-row-fixture.js';

// The same bot update open in several repositories, in the list: one group with
// a header saying what they share, each member keeping its own row, and one
// button for the ones that can be merged (#6208).

type Group = Extract<Part, { kind: 'same-title' }>;
type Member = Group['members'][number];

const TITLE = 'chore(deps): update dependency vite to v8.1.0';
const all: ReturnType<typeof createRowCells>[] = [];

const member = (
  number: number,
  ci = 'success',
  over: Record<string, unknown> = {},
): Member => {
  const row = pullRow(number, {
    title: TITLE,
    mergeAction: { kind: 'open', id: `merge-${number}`, press: () => {} },
  });
  const repo = `demo-owner/repo-${number}`;
  Object.assign(row.row.item, { repo, ci, headSha: `sha-${number}`, ...over });
  row.row.ci = {
    ...row.row.ci,
    model: pullCiPill(row.row.item as unknown as PullRequestItem).model,
  } as typeof row.row.ci;
  row.row.rowKey = `github/${repo}#${number}`;
  return { ...row, matched: true };
};

const group = (...members: Member[]): Part => ({
  kind: 'same-title',
  members,
});

function setup() {
  const cells = createRowCells({
    ago: () => '',
    titleHover: { track: () => {}, prune: () => {} },
    prefetch: () => {},
  } as unknown as Parameters<typeof createRowCells>[0]);
  all.push(cells);
  const list = document.body.appendChild(document.createElement('div'));
  const pulls = cells.pullList<never>(list);
  const asked: string[][] = [];
  list.addEventListener('merge-same-title', (event) => {
    asked.push((event as CustomEvent<{ keys: string[] }>).detail.keys);
  });
  const draw = (...parts: Part[]) =>
    pulls.draw(parts, { oneLine: false, phone: false });
  return { list, draw, asked };
}

const text = (node: Element | null) =>
  node?.textContent?.replace(/\s+/g, ' ').trim();

const mergeSameButton = (list: Element) =>
  list.querySelector<HTMLButtonElement>(
    '.stack-head .merge-same-button',
  ) as HTMLButtonElement;

afterEach(() => {
  for (const cells of all.splice(0)) cells.destroy();
  document.body.replaceChildren();
});

test('the group is named by its title and says how many and how bad', () => {
  const { list, draw } = setup();

  draw(group(member(1), member(2, 'failure'), member(3)));

  const found = list.querySelector(':scope > div.stack-group') as HTMLElement;
  expect(found.getAttribute('role')).toBe('group');
  const named = document.getElementById(
    found.getAttribute('aria-labelledby') ?? '',
  );
  expect(text(named)).toBe(
    `Same title ${TITLE} 3 repositories · 3 open · worst check state: failed`,
  );
  expect(text(found.querySelector('.stack-head .ci-word'))).toBe('Failed');
  expect(found.querySelectorAll(':scope > ol > li > .row')).toHaveLength(3);
});

test('a group of queued rows says Queued, as they do', () => {
  const { list, draw } = setup();
  const queued = {
    queuedOnly: true,
    checks: { passed: 0, running: 0, waiting: 1, failed: 0 },
  };

  draw(group(member(1, 'pending', queued), member(2, 'pending', queued)));

  const head = list.querySelector('.same-title-group .stack-head') as Element;
  expect(text(head.querySelector('.ci-word'))).toBe('Queued');
  expect(head.querySelector('.ci-pill')?.classList).toContain('queued');
  expect(text(head.querySelector('.stack-facts'))).toContain(
    'worst check state: queued',
  );
});

test('each row keeps its own Merge, its repository and no step', () => {
  const { list, draw } = setup();

  draw(group(member(1), member(2)));

  for (const row of list.querySelectorAll('.row')) {
    expect(row.querySelector('.stack-step')).toBeNull();
    expect(row.querySelector('.repo-name')?.classList).not.toContain('sr-only');
    expect(row.querySelector('#merge-1, #merge-2')).not.toBeNull();
  }
});

test('Merge N counts the green, mergeable members and asks for all of them', () => {
  const { list, draw, asked } = setup();

  draw(group(member(1), member(2, 'pending'), member(3)));
  const button = mergeSameButton(list);

  expect(text(button)).toBe('Merge 2');
  expect(button.title).toBe('Left out: demo-owner/repo-2 #2: checks running');
  button.click();
  expect(asked).toEqual([
    [
      'github/demo-owner/repo-1#1',
      'github/demo-owner/repo-2#2',
      'github/demo-owner/repo-3#3',
    ],
  ]);
});

test('with nothing to merge the button stays, says why and does nothing', () => {
  const { list, draw, asked } = setup();

  draw(group(member(1, 'failure'), member(2, 'pending')));
  const button = mergeSameButton(list);

  expect(text(button)).toBe('Merge 0');
  expect(button.getAttribute('aria-disabled')).toBe('true');
  const why = document.getElementById(
    button.getAttribute('aria-describedby') ?? '',
  );
  expect(text(why)).toBe(
    'Left out: demo-owner/repo-1 #1: checks failed; demo-owner/repo-2 #2: checks running',
  );
  button.click();
  expect(asked).toEqual([]);
});

test('the group is shaded and closed off from what follows', () => {
  const style = document.head.appendChild(document.createElement('style'));
  style.textContent =
    ':root { --surface-sunken: rgb(1, 2, 3); --border-strong: rgb(4, 5, 6); }';
  const { list, draw } = setup();

  draw(group(member(1), member(2)), member(3) as unknown as Part);

  const found = list.querySelector('.same-title-group') as HTMLElement;
  expect(getComputedStyle(found).backgroundColor).toBe('rgb(1, 2, 3)');
  expect(getComputedStyle(found).borderBottom).toBe('1px solid rgb(4, 5, 6)');
  style.remove();
});

test('the header has one button that explains the group', async () => {
  const { list, draw } = setup();
  draw(group(member(1), member(2)));

  const info = list.querySelector<HTMLButtonElement>(
    '.stack-head button.info-button',
  ) as HTMLButtonElement;
  expect(info.getAttribute('aria-label')).toBe('About this group');
  info.click();

  await vi.waitFor(() =>
    expect(text(list.querySelector('.stack-head .info-text'))).toContain(
      'same title',
    ),
  );
});

test('the group has no accessibility violations', async () => {
  const { list, draw } = setup();
  draw(group(member(1), member(2, 'failure')));

  const found = await axe.run(list, {
    runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'],
  });

  expect(found.violations).toEqual([]);
});

test('a kept group moves on with its rows', () => {
  const { list, draw } = setup();

  draw(group(member(1), member(2, 'pending')));
  draw(group(member(1), member(2)));

  expect(text(mergeSameButton(list))).toBe('Merge 2');
});
