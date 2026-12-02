import { unmount } from 'svelte';
import { afterEach, expect, test, vi } from 'vitest';
import {
  type LinkedPullRequest,
  linkedPillId,
  linkedRow,
} from '#lib/linked-pull-requests.js';
import { createTitleHover } from '#lib/title-hover.js';
import { ciPillModel } from '#lib/ui/ci-pill-model.js';
import { createRowCells } from './index.js';

vi.mock('svelte', async (original) => {
  const real = await original<typeof import('svelte')>();
  return { ...real, unmount: vi.fn(real.unmount) };
});

// An issue row is drawn whole, element included, at the end of a list.

const cells = createRowCells({
  ago: (iso) => `at ${iso.slice(8, 10)}`,
  titleHover: createTitleHover(),
  prefetch: { enter: () => {}, leave: () => {} },
});

const item = {
  forge: 'github',
  repo: 'demo-owner/demo-repo',
  number: 12,
  title: 'Search forgets the filter',
  labels: [{ name: 'Bug', color: 'd73a4a' }],
  author: 'demo-user',
  authorUrl: 'https://example.com/demo-user',
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-02T00:00:00Z',
};

const pull = (number: number, draft = false): LinkedPullRequest => ({
  forge: 'github',
  repo: item.repo,
  number,
  draft,
  ci: 'success',
  checks: { passed: 2, running: 0, waiting: 0, failed: 0 },
  awaitingWorkflowApproval: false,
  checksIncomplete: false,
  pageUrl: `/pull-requests.html?pr=${number}`,
});

const ci = (pr: LinkedPullRequest) => {
  const model = ciPillModel({
    cls: 'success',
    glyph: 'success',
    word: 'Passed',
    counts: pr.checks,
  });
  return {
    badge: { model, earlier: undefined },
    label: model.word,
    segments: model.segments,
  };
};

type Props = Parameters<typeof cells.drawIssueRow<LinkedPullRequest>>[1];

function draw(over: Partial<Props> = {}) {
  const list = document.createElement('div');
  document.body.appendChild(list);
  const opened: string[] = [];
  const picked: string[] = [];
  const linked: [number, string][] = [];
  cells.drawIssueRow(list, {
    rowKey: 'github/demo-owner/demo-repo#12',
    item,
    logoUrl: undefined,
    triggerId: 'details-trigger-x',
    activeLabel: '',
    detailsRef: {
      forge: item.forge,
      repo: item.repo,
      subject: 'issue',
      number: item.number,
    },
    pills: [
      linkedRow('x', item.repo, [pull(20)], () => null),
      linkedRow('x:refs', item.repo, [pull(21, true)], () => null, 'refs'),
    ],
    onOpen: (id) => opened.push(id),
    onLabelClick: (name) => picked.push(name),
    onOpenLinked: (pr, id) => linked.push([pr.number, id]),
    ...over,
  });
  const row = list.lastElementChild as HTMLElement;
  return { row, opened, picked, linked };
}

const shape = (el: Element) => [...el.children].map((c) => c.classList[0]);

afterEach(() => {
  cells.destroy();
  document.body.replaceChildren();
});

test('draws the whole row into its element at once, with no text between', () => {
  const { row } = draw();

  expect(shape(row)).toEqual(['repo', 'title-cell', 'row-meta', 'go']);
  expect(shape(row.querySelector('.title-cell') as Element)).toEqual([
    'title',
    'label-chip',
    'linked-prs',
    'linked-prs',
  ]);
  expect(shape(row.querySelector('.row-meta') as Element)).toEqual([
    'author',
    'created',
    'updated',
    'empty-cell',
  ]);
  expect(row.querySelector('.go')?.textContent).toBe('→');
  const stray = [row, ...row.querySelectorAll('.title-cell, .row-meta')]
    .flatMap((el) => [...el.childNodes])
    .filter((node) => node.nodeType === Node.TEXT_NODE && node.textContent);
  expect(stray).toEqual([]);
});

test('the component makes the row element, and the key live updates find it by', () => {
  const { row } = draw();

  expect(row.className).toBe('row issue-row');
  expect(row.dataset.issueKey).toBe('github/demo-owner/demo-repo#12');
  expect(row.parentElement?.childElementCount).toBe(1);
});

test('an issue with no linked pull request draws no pill group', () => {
  const { row } = draw({
    pills: [
      linkedRow('x', item.repo, [], () => null),
      linkedRow('x:refs', item.repo, undefined, () => null, 'refs'),
    ],
  });

  expect(row.querySelector('.linked-prs')).toBeNull();
});

test('the title, a label chip and a linked pill each answer a click', () => {
  const { row, opened, picked, linked } = draw();

  row.querySelector<HTMLElement>('button.title')?.click();
  row.querySelector<HTMLElement>('.label-chip')?.click();
  row.querySelectorAll<HTMLElement>('button.linked-pr')[1]?.click();

  expect(opened).toEqual(['details-trigger-x']);
  expect(picked).toEqual(['Bug']);
  expect(linked).toEqual([[21, linkedPillId('x:refs', pull(21))]]);
});

// In the turn the row is drawn, not a flush later.
test("a linked pill's CI badge shows its tip on a tap at once", () => {
  const { row, linked } = draw({
    pills: [linkedRow('x', item.repo, [pull(20)], ci)],
  });
  const badge = row.querySelector('.linked-pr .ci-pill') as HTMLElement;
  const box = (
    badge.querySelector('.ci-seg[data-tip]') as HTMLElement
  ).getBoundingClientRect();
  const at = {
    bubbles: true,
    pointerType: 'touch',
    clientX: box.left + box.width / 2,
    clientY: box.top + box.height / 2,
  };

  badge.dispatchEvent(new PointerEvent('pointerdown', at));
  badge.dispatchEvent(new PointerEvent('click', at));

  expect(document.querySelector('[role="tooltip"]')?.textContent).toBe(
    '2 checks passed',
  );
  expect(linked).toEqual([]);
});

test("the row's last cell takes no part in what is seen", () => {
  const { row } = draw();
  const cell = row.querySelector('.empty-cell') as Element;

  expect(getComputedStyle(cell).visibility).toBe('hidden');
});

test('prune lets go of a row that left the page, and only that one', () => {
  vi.mocked(unmount).mockClear();
  const gone = draw();
  const kept = draw();

  gone.row.remove();
  expect(unmount).not.toHaveBeenCalled();
  cells.prune();

  expect(unmount).toHaveBeenCalledTimes(1);
  expect(kept.row.childElementCount).toBe(4);
});

// The board draws a changed row at the end of the list and moves it to the old
// one's place (#5466). Pruning the old row must not take the new one with it.
test('a row drawn to replace a middle one survives the prune of the old', () => {
  const list = document.createElement('div');
  document.body.appendChild(list);
  const make = (number: number) =>
    cells.drawIssueRow(list, {
      rowKey: `github/demo-owner/demo-repo#${number}`,
      item: { ...item, number },
      logoUrl: undefined,
      triggerId: `details-trigger-${number}`,
      activeLabel: '',
      detailsRef: { ...item, subject: 'issue', number },
      pills: [],
      onOpen: () => {},
      onLabelClick: () => {},
      onOpenLinked: () => {},
    });
  const [a, b, c] = [make(1), make(2), make(3)];
  const fresh = make(2);

  b.replaceWith(fresh);
  cells.prune();

  expect([...list.children]).toEqual([a, fresh, c]);
  expect(fresh.childElementCount).toBe(4);
});
