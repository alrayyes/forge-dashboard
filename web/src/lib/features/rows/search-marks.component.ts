import { flushSync } from 'svelte';
import { afterEach, expect, test } from 'vitest';
import { page } from 'vitest/browser';
import { closingRow } from '#lib/closing-issues.js';
import { fitMarkedCuts } from '#lib/ui/fit-marked-cuts.js';
import { createTitleHover } from '#lib/ui/title-hover.js';
import { createRowCells } from './index.js';
import { type Over, pullRow } from './pull-row-fixture.js';

// A search marks what matched in a row, and never leaves a match hidden
// (#8468).

const REPO = 'demo-owner/demo-repo';

const cells = createRowCells({
  ago: (iso) => iso.slice(8, 10),
  titleHover: createTitleHover(),
  prefetch: { enter: () => {}, leave: () => {} },
});

afterEach(() => {
  cells.destroy();
  document.body.replaceChildren();
});

async function draw(number: number, term: string, over: Over = {}) {
  await page.viewport(900, 800);
  const el = document.body
    .appendChild(document.createElement('div'))
    .appendChild(document.createElement('div'));
  el.id = 'pr-rows';
  cells.pullList<never>(el).draw([pullRow(number, { term, ...over })], {
    oneLine: false,
    phone: false,
  });
  flushSync();
  await document.fonts.ready;
  return el;
}

const marked = (el: Element) =>
  [...el.querySelectorAll('mark')].map((mark) => mark.textContent);

const issue = (number: number) => ({
  repo: REPO,
  number,
  state: 'open' as const,
  tracked: true,
  url: `https://example.com/${REPO}/issues/${number}`,
  pageUrl: `/issues.html?issue=github/${REPO}/${number}`,
});

test('every occurrence in the title is marked, and the name stays', async () => {
  const el = await draw(7, 'merge', { title: 'Merge before the merge' });
  expect(marked(el)).toEqual(['Merge', 'merge']);
  const title = el.querySelector('button.title') as HTMLElement;
  expect(title.getAttribute('aria-label')).toBe('#7 Merge before the merge');
  expect(title.textContent?.replace(/\s+/g, ' ').trim()).toBe(
    '#7 Merge before the merge',
  );
});

test('a number is marked after its #, from its start', async () => {
  const el = await draw(412, '#41', { title: 'error 41' });
  expect(marked(el)).toEqual(['41']);
  expect(el.querySelector('.num mark')?.textContent).toBe('41');
  cells.destroy();
  document.body.replaceChildren();
  expect(marked(await draw(1410, '41', { title: 'quiet' }))).toEqual([]);
});

test('a linked issue behind "+N" shows, with its number marked', async () => {
  const el = await draw(7, '41', {
    title: 'quiet',
    pills: [closingRow('k', REPO, [1, 2, 3, 415].map(issue), '41') as never],
    onOpenRelated: () => {},
  });
  const pills = [...el.querySelectorAll('.linked-pr')].map((pill) =>
    pill.textContent?.trim(),
  );
  expect(pills).toEqual(['#1', '#2', '#415']);
  expect(el.querySelector('.linked-pr mark')?.textContent).toBe('41');
  expect(el.querySelector('.linked-pr-more')?.textContent?.trim()).toBe('+1');
});

test('the milestone chip marks its name, above the fill', async () => {
  const el = await draw(7, 'spring', {
    title: 'quiet',
    item: {
      ...pullRow(7).row.item,
      title: 'quiet',
      milestone: {
        number: 1,
        title: 'Spring cleanup',
        openCount: 1,
        closedCount: 3,
      },
    },
    milestoneOpens: { onOpenIssue: () => {}, onOpenLinked: () => {} },
  });
  const mark = el.querySelector('.milestone-chip mark') as HTMLElement;
  expect(mark.textContent).toBe('Spring');
  const box = mark.getBoundingClientRect();
  expect(
    document.elementFromPoint(
      box.left + box.width / 2,
      box.top + box.height / 2,
    ),
  ).toBe(mark);
});

const long = `${'word '.repeat(60)}needle`;

const inside = (mark: Element, box: Element) => {
  const m = mark.getBoundingClientRect();
  const b = box.getBoundingClientRect();
  return m.right <= b.right + 1 && m.bottom <= b.bottom + 1;
};

test('a title whose matches all sit past the cut shows whole', async () => {
  const el = await draw(7, 'needle', { title: long });
  const text = el.querySelector('.title-text') as HTMLElement;
  const mark = text.querySelector('mark') as HTMLElement;
  expect(inside(mark, text)).toBe(false);
  fitMarkedCuts(el);
  expect(inside(mark, text)).toBe(true);
});

test('a title with a match before the cut stays cut', async () => {
  const el = await draw(7, 'word', { title: long });
  const text = el.querySelector('.title-text') as HTMLElement;
  const height = text.clientHeight;
  fitMarkedCuts(el);
  expect(text.clientHeight).toBe(height);
});

test('a milestone name cut before its match shows whole', async () => {
  const el = await draw(7, 'needle', {
    title: 'quiet',
    item: {
      ...pullRow(7).row.item,
      title: 'quiet',
      milestone: { number: 1, title: long },
    },
    milestoneOpens: { onOpenIssue: () => {}, onOpenLinked: () => {} },
  });
  const name = el.querySelector('.milestone-chip-name') as HTMLElement;
  const mark = name.querySelector('mark') as HTMLElement;
  expect(inside(mark, name)).toBe(false);
  fitMarkedCuts(el);
  expect(inside(mark, name)).toBe(true);
});

test('a marked linked number reads as one, with no gap round the mark', async () => {
  const el = await draw(7, '41', {
    title: 'quiet',
    pills: [closingRow('k', REPO, [415].map(issue), '41') as never],
    onOpenRelated: () => {},
  });
  const pill = el.querySelector('.linked-pr') as HTMLElement;
  const mark = pill.querySelector('mark') as HTMLElement;
  const rest = [...mark.parentNode!.childNodes].find(
    (node) => node.textContent === '5',
  );
  const after = document.createRange();
  after.selectNodeContents(rest!);
  expect(
    after.getBoundingClientRect().left - mark.getBoundingClientRect().right,
  ).toBeLessThan(1);
});

test('the underline of a mark in a milestone name is not clipped', async () => {
  const el = await draw(7, 'spring', {
    title: 'quiet',
    item: {
      ...pullRow(7).row.item,
      title: 'quiet',
      milestone: { number: 1, title: 'Spring cleanup' },
    },
    milestoneOpens: { onOpenIssue: () => {}, onOpenLinked: () => {} },
  });
  const name = el.querySelector('.milestone-chip-name') as HTMLElement;
  const mark = name.querySelector('mark') as HTMLElement;
  // Offset and thickness reach 4px under the baseline of the mark.
  expect(
    name.getBoundingClientRect().bottom - mark.getBoundingClientRect().bottom,
  ).toBeGreaterThanOrEqual(2);
});
