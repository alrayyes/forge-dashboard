import { mount, tick, unmount } from 'svelte';
import { SvelteMap } from 'svelte/reactivity';
import { afterEach, expect, test } from 'vitest';
import { page } from 'vitest/browser';
import { type ClosingIssue, closingRow } from '#lib/closing-issues.js';
import { createTitleHover } from '#lib/title-hover.js';
import CiPill from '#lib/ui/CiPill.svelte';
import { ciPillModel } from '#lib/ui/ci-pill-model.js';
import { createRowCells } from './index.js';

// A pull request row is drawn whole, into the row element the board builds.
// The board then puts what it builds by hand into the slots handed back.

const cells = createRowCells({
  ago: (iso) => `at ${iso.slice(8, 10)}`,
  titleHover: createTitleHover(),
  prefetch: { enter: () => {}, leave: () => {} },
});

const item = {
  forge: 'github',
  repo: 'demo-owner/demo-repo',
  number: 7,
  title: 'chore(main): release 0.74.2',
  behind: true,
  url: 'https://example.com/demo-owner/demo-repo/pull/7',
  labels: [{ name: 'Bug', color: 'd73a4a' }],
  author: 'demo-user',
  authorUrl: 'https://example.com/demo-user',
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-02T00:00:00Z',
};

const closing = (number: number): ClosingIssue => ({
  repo: item.repo,
  number,
  url: `https://example.com/issues/${number}`,
  pageUrl: `/issues.html?issue=github/${item.repo}/${number}`,
});

const failed = () =>
  ciPillModel({
    cls: 'failure',
    glyph: 'failure',
    word: 'Failed',
    counts: { passed: 8, running: 0, waiting: 0, failed: 3 },
  });

type Props = Parameters<typeof cells.drawPullRequestRow<ClosingIssue>>[1];

function draw(over: Partial<Props> = {}) {
  const row = document.createElement('div');
  row.className = 'row';
  document.body.appendChild(row);
  const opened: string[] = [];
  const picked: string[] = [];
  const linked: [number, string][] = [];
  const pipelines: Element[] = [];
  const comments: string[] = [];
  const slots = cells.drawPullRequestRow(row, {
    item,
    logoUrl: undefined,
    triggerId: 'details-trigger-x',
    activeLabel: '',
    detailsRef: {
      forge: item.forge,
      repo: item.repo,
      subject: 'pull-request',
      number: item.number,
    },
    pills: [
      closingRow('x', item.repo, [closing(20)]),
      closingRow('x:refs', item.repo, [closing(21)]),
    ],
    release: true,
    armed: false,
    actions: true,
    blockedReason: null,
    closeLock: null,
    ci: {
      model: failed(),
      id: 'pipeline-trigger-x',
      onopen: (button) => pipelines.push(button),
    },
    merge: { status: 'blocked', ci: 'success', conflict: {}, earlier: '' },
    review: {
      item: { reviewComments: 2 },
      triggerId: 'review-pill-x',
      onOpen: (id) => comments.push(id),
    },
    onOpen: (id) => opened.push(id),
    onLabelClick: (name) => picked.push(name),
    onOpenLinked: (issue, id) => linked.push([issue.number, id]),
    ...over,
  });
  return { row, slots, opened, picked, linked, pipelines, comments };
}

const shape = (el: Element) => [...el.children].map((c) => c.classList[0]);
const at = (el: Element, selector: string) =>
  el.querySelector(selector) as HTMLElement;

afterEach(() => {
  cells.destroy();
  document.body.replaceChildren();
});

test('draws the whole row into its element at once, with no text between', () => {
  const { row } = draw();

  expect(shape(row)).toEqual(['repo', 'title-cell', 'row-meta', 'go']);
  expect(shape(at(row, '.title-cell'))).toEqual([
    'title',
    'label-chip',
    'linked-prs',
    'linked-prs',
    'release-version',
    'release-behind-note',
  ]);
  expect(shape(at(row, '.row-meta'))).toEqual([
    'author',
    'created',
    'updated',
    'status-cell',
  ]);
  expect(shape(at(row, '.status-cell'))).toEqual([
    'state-group',
    'status-flags',
    'wait-slot',
    'row-action-bar',
  ]);
  expect(shape(at(row, '.status-flags'))).toEqual([
    'merge-pill',
    'pill-tip-host',
  ]);
  expect(shape(at(row, '.ci-slot'))).toEqual(['ci-pill']);
  expect(at(row, '.go').textContent).toBe('→');
  const stray = [
    row,
    ...row.querySelectorAll(
      '.title-cell, .row-meta, .status-cell, .status-flags',
    ),
  ]
    .flatMap((el) => [...el.childNodes])
    .filter((node) => node.nodeType === Node.TEXT_NODE && node.textContent);
  expect(stray).toEqual([]);
});

test('hands back the cells and the slots for what the board builds', () => {
  const { row, slots } = draw();

  expect(slots.titleCell).toBe(at(row, ':scope > .title-cell'));
  expect(slots.statusCell).toBe(at(row, '.row-meta > .status-cell'));
  expect(slots.ciSlot).toBe(at(row, '.state-group > .ci-slot'));
  expect(slots.waitSlot).toBe(at(row, '.status-cell > .wait-slot'));
  expect(slots.waitSlot.matches(':empty')).toBe(true);
  expect(slots.bar).toBe(at(row, '.status-cell > .row-action-bar'));
  expect(slots.bar?.childElementCount).toBe(0);
});

test('a row with nothing extra draws none of the optional parts', () => {
  const { row, slots } = draw({
    pills: [
      closingRow('x', item.repo, []),
      closingRow('x:refs', item.repo, undefined),
    ],
    release: false,
    actions: false,
    merge: { status: 'mergeable', ci: 'success', conflict: {}, earlier: '' },
    review: { item: {}, triggerId: 'none', onOpen: () => {} },
  });

  expect(shape(at(row, '.title-cell'))).toEqual(['title', 'label-chip']);
  expect(shape(slots.statusCell)).toEqual(['state-group', 'wait-slot']);
  expect(slots.bar).toBeNull();
});

test('the title, a chip, a closing pill and the comment pill answer a click', () => {
  const { row, opened, picked, linked, comments } = draw();

  at(row, 'button.title').click();
  at(row, '.label-chip').click();
  row.querySelectorAll<HTMLElement>('button.linked-pr')[1]?.click();
  at(row, 'button.review-pill').click();

  expect(opened).toEqual(['details-trigger-x']);
  expect(picked).toEqual(['Bug']);
  expect(linked.map(([number]) => number)).toEqual([21]);
  expect(comments).toEqual(['review-pill-x']);
});

// In the turn the row is drawn, not a flush later.
test('the CI pill opens the pipeline at once', () => {
  const { row, pipelines } = draw();
  const pill = at(row, '.ci-slot > .ci-pill');

  pill.click();

  expect(pill.id).toBe('pipeline-trigger-x');
  expect(pipelines).toEqual([pill]);
});

// The board draws rows in the middle of applying a read. Flushing there runs
// every update that is waiting, and an error in any of them stops the rows.
test('drawing a row runs no update that is waiting elsewhere', async () => {
  const box = new SvelteMap([['word', 'Running']]);
  const target = document.body.appendChild(document.createElement('div'));
  const other = mount(CiPill, {
    target,
    props: {
      get model() {
        const word = box.get('word') ?? '';
        return ciPillModel({ cls: 'none', glyph: '', word });
      },
    },
  });
  box.set('word', 'Passed');

  draw();

  expect(target.textContent).toBe('Running');
  await tick();
  expect(target.textContent).toBe('Passed');
  await unmount(other);
});

test('the parts bring their own look into the row', async () => {
  await page.viewport(1280, 800);
  const { slots } = draw();
  const style = (el: Element | null) => getComputedStyle(el as Element);

  expect(style(slots.statusCell).display).toBe('flex');
  // Beside the status the bar has no box of its own.
  expect(style(slots.bar).display).toBe('contents');
});

test('prune lets go of a row that left the page, and only that one', () => {
  const gone = draw();
  const kept = draw();

  gone.row.remove();
  cells.prune();

  expect(gone.row.childElementCount).toBe(0);
  expect(kept.row.childElementCount).toBe(4);
});
