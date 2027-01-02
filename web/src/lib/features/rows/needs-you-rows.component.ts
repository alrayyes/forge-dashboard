import axe from 'axe-core';
import { flushSync } from 'svelte';
import { afterEach, expect, test } from 'vitest';
import { forgeNotices } from '#lib/forge-notices.svelte.js';
import { createTitleHover } from '#lib/ui/title-hover.js';
import { createRowCells, type IssuePart } from './index.js';
import { pullRow } from './pull-row-fixture.js';

// A pull request or issue that waits on me says so on its row (#8876).

const cells = createRowCells({
  ago: (iso) => iso,
  titleHover: createTitleHover(),
  prefetch: { enter: () => {}, leave: () => {} },
});

const realFetch = window.fetch;
afterEach(() => {
  forgeNotices.reset();
  window.fetch = realFetch;
  document.body.replaceChildren();
});

const notice = (number: number, ...kinds: string[]) => ({
  forge: 'github',
  fullName: 'demo-owner/demo-repo',
  number,
  kinds,
});

async function read(...notifications: ReturnType<typeof notice>[]) {
  window.fetch = (async () =>
    Response.json({ forgejo: 'on', notifications })) as unknown as typeof fetch;
  await forgeNotices.read();
  flushSync();
}

const host = () => document.body.appendChild(document.createElement('div'));
const chips = (el: Element) =>
  [...el.querySelectorAll('.attr-chip[class*="needs-"]')].map((c) =>
    c.textContent?.replace(/\s+/g, ' ').trim(),
  );

function pulls(el: Element, closed = false) {
  cells
    .pullList<never>(el as HTMLElement)
    .draw([pullRow(7, { closed })], { oneLine: false, phone: false });
}

function issues(el: Element, closed = false) {
  const { row } = pullRow(9);
  const part = {
    kind: 'row',
    row: {
      rowKey: row.rowKey,
      item: row.item,
      logoUrl: undefined,
      triggerId: 'details-trigger-9',
      detailsRef: { ...row.detailsRef, subject: 'issue' },
      pills: [],
      closed,
      onOpen: () => {},
      onOpenLinked: () => {},
    },
  } as unknown as IssuePart<never>;
  cells.issueList<never>(el as HTMLElement).draw([part]);
}

test('a pull request row says why, and stops when the line goes', async () => {
  const el = host();
  pulls(el);
  expect(chips(el)).toEqual([]);

  await read(notice(7, 'reviewRequest', 'mention'));
  expect(chips(el)).toEqual(['Review requested, mentions you (needs you)']);

  await read();
  expect(chips(el)).toEqual([]);
});

test('an issue row says why', async () => {
  await read(notice(9, 'assigned'));
  const el = host();
  issues(el);
  flushSync();

  expect(chips(el)).toEqual(['Assigned to you (needs you)']);
});

test.each([
  ['pull request', pulls, 7],
  ['issue', issues, 9],
])('a closed %s row has none', async (_, draw, number) => {
  await read(notice(number, 'mention'));
  const el = host();
  draw(el, true);
  flushSync();

  expect(chips(el)).toEqual([]);
});

test('the chip is no button and passes the scan', async () => {
  await read(notice(7, 'mention'));
  const el = host();
  pulls(el);
  flushSync();

  expect(el.querySelector('.attr-chip[class*="needs-"]')?.tagName).toBe('SPAN');
  const { violations } = await axe.run(el, {
    runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'],
  });
  expect(violations).toEqual([]);
});
