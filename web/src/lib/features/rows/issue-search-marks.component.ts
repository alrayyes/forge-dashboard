import { flushSync } from 'svelte';
import { afterEach, expect, test } from 'vitest';
import { page } from 'vitest/browser';
import { fitMarkedCuts } from '#lib/ui/fit-marked-cuts.js';
import { createTitleHover } from '#lib/ui/title-hover.js';
import { createRowCells, type IssuePart } from './index.js';

// A search marks what matched on the Issues list, and in a milestone's group
// heading (#8469).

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

type Row = Extract<IssuePart<never>, { kind: 'row' }>['row'];

function row(number: number, title: string, term: string, milestone?: string) {
  return {
    kind: 'row' as const,
    row: {
      rowKey: `github/${REPO}#${number}`,
      term,
      item: {
        forge: 'github',
        repo: REPO,
        number,
        title,
        labels: [],
        author: 'demo-user',
        authorUrl: 'https://example.com/demo-user',
        createdAt: '2026-01-01T00:00:00Z',
        updatedAt: '2026-01-02T00:00:00Z',
        milestone: milestone
          ? { number: 1, title: milestone, openCount: 1, closedCount: 3 }
          : undefined,
      },
      logoUrl: undefined,
      triggerId: `details-trigger-${number}`,
      detailsRef: { forge: 'github', repo: REPO, subject: 'issue', number },
      pills: [],
      onOpen: () => {},
      onOpenLinked: () => {},
      milestoneOpens: { onOpenIssue: () => {}, onOpenLinked: () => {} },
    } as Row,
  };
}

async function draw(...parts: IssuePart<never>[]) {
  await page.viewport(900, 800);
  const el = document.body
    .appendChild(document.createElement('div'))
    .appendChild(document.createElement('div'));
  el.id = 'issue-rows';
  cells.issueList<never>(el).draw(parts);
  flushSync();
  await document.fonts.ready;
  return el;
}

const marked = (el: Element) =>
  [...el.querySelectorAll('mark')].map((mark) => mark.textContent);

test('an issue row marks its title and its milestone', async () => {
  const el = await draw(
    row(7, 'Write the spring notes', 'spring', 'Spring release'),
  );
  expect(marked(el.querySelector('.title-text') as Element)).toEqual([
    'spring',
  ]);
  expect(el.querySelector('.milestone-chip mark')?.textContent).toBe('Spring');
});

test('a number is marked from its start', async () => {
  const el = await draw(row(412, 'quiet', '41'), row(1410, 'quiet', '41'));
  expect(marked(el)).toEqual(['41']);
  expect(el.querySelector('.num mark')?.textContent).toBe('41');
});

test('a clear box leaves no marks', async () => {
  const el = await draw(row(7, 'Write the spring notes', '', 'Spring release'));
  expect(marked(el)).toEqual([]);
});

test('a title cut before its match shows whole', async () => {
  const el = await draw(row(7, `${'word '.repeat(60)}needle`, 'needle'));
  const text = el.querySelector('.title-text') as HTMLElement;
  const inside = () =>
    (text.querySelector('mark') as HTMLElement).getBoundingClientRect()
      .bottom <=
    text.getBoundingClientRect().bottom + 1;
  fitMarkedCuts(el);
  expect(inside()).toBe(true);
});

const heading = (name: string, term: string) => ({
  kind: 'heading' as const,
  heading: {
    group: {
      forge: 'github',
      repo: REPO,
      name,
      count: 1,
      milestone: {
        key: 'spring',
        repos: [REPO],
        datesDiffer: false,
        closed: 3,
        total: 4,
      },
    },
    by: 'milestone' as const,
    term,
    info: undefined,
    pulls: false,
  },
});

test('grouped by milestone, the mark is on the group heading', async () => {
  const el = await draw(
    heading('Spring release', 'spring') as never,
    row(7, 'quiet', 'spring'),
  );
  expect(el.querySelector('.milestone-name mark')?.textContent).toBe('Spring');
  expect(el.querySelector('.milestone-meter')?.getAttribute('aria-label')).toBe(
    'Progress of Spring release',
  );
});
