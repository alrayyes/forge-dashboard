import { mount, unmount } from 'svelte';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { page } from 'vitest/browser';
import { type ClosingIssue, closingRow } from '#lib/closing-issues.js';
import {
  type LinkedPullRequest,
  linkedRow,
} from '#lib/linked-pull-requests.js';
import { ciPillModel } from '#lib/ui/ci-pill-model.js';
import ItemPills from '#lib/ui/ItemPills.svelte';
import { createTitleHover } from '#lib/ui/title-hover.js';
import { teachShippedForges } from '../../data/forges-fixture';
import { createRowCells } from './index.js';
import { pullRow } from './pull-row-fixture.js';

// A lead word never stays at the end of a line while its number starts the
// next (#5888, #7990): "Closes #12" and "Refs #21" wrap together. The row is
// the real one, drawn by the pull request list under the app's stylesheet.

beforeEach(teachShippedForges);

const cells = createRowCells({
  ago: () => '6m ago',
  titleHover: createTitleHover(),
  prefetch: { enter: () => {}, leave: () => {} },
});

const REPO = 'demo-owner/demo-repo';
const closing = (
  number: number,
  over: Partial<ClosingIssue> = {},
): ClosingIssue => ({
  repo: REPO,
  number,
  url: `https://example.com/issues/${number}`,
  pageUrl: `/issues.html?issue=github/${REPO}/${number}`,
  state: 'open',
  ...over,
});

afterEach(() => {
  cells.destroy();
  document.body.replaceChildren();
});

async function draw(width: number) {
  await page.viewport(width, 900);
  const el = document.body
    .appendChild(document.createElement('div'))
    .appendChild(document.createElement('div'));
  el.id = 'pr-rows';
  const base = pullRow(7, { chips: [] });
  const pulls = [
    {
      ...base,
      row: {
        ...base.row,
        item: {
          ...base.row.item,
          labels: [
            { name: 'kind/bug', color: 'd73a4a' },
            { name: 'topic/web', color: '008672' },
          ],
        },
        pills: [
          closingRow('wrap', REPO, [
            closing(12),
            closing(14, { state: 'closed' }),
          ]),
          closingRow('wrap:refs', REPO, [
            closing(21, { relation: 'refs' }),
            closing(22, { relation: 'refs' }),
          ]),
        ],
      },
    },
  ];
  cells
    .pullList<never>(el)
    .draw(pulls as never, { oneLine: false, phone: true });
  await document.fonts.ready;
  await new Promise((done) =>
    requestAnimationFrame(() => requestAnimationFrame(done)),
  );
  return el;
}

const middle = (el: Element) => {
  const r = el.getBoundingClientRect();
  return r.top + r.height / 2;
};

test('on a phone, a lead word shares its line with its first number at every width', async () => {
  for (let width = 320; width <= 430; width += 5) {
    const el = await draw(width);
    const leads = [...el.querySelectorAll('.linked-pr-lead')];
    expect(leads.map((l) => l.textContent?.trim())).toEqual(['Closes', 'Refs']);
    for (const lead of leads) {
      const next = lead.nextElementSibling;
      const number = next?.matches('.linked-pr')
        ? next
        : next?.querySelector('.linked-pr');
      expect(number, `a number follows the lead at ${width}px`).toBeTruthy();
      expect(
        Math.abs(middle(lead) - middle(number as Element)),
        `${lead.textContent?.trim()} at ${width}px`,
      ).toBeLessThan(8);
    }
    cells.destroy();
    document.body.replaceChildren();
  }
});

// The unit around the lead word gives its first pill less room than the row,
// and a long cross-repository name still has to give way before the pill
// leaves the row (dashboard-refs-filter.component.ts, at 390px).
test('a long cross-repository first pill is cut short inside the row on a phone', async () => {
  await page.viewport(390, 900);
  const row = document.body.appendChild(document.createElement('div'));
  row.className = 'title-cell';
  row.style.width = '390px';
  const long = 'acme/a-very-long-repository-name-that-cannot-fit-a-phone-row';
  const pull = (number: number): LinkedPullRequest => ({
    forge: 'github',
    repo: long,
    number,
    draft: true,
    ci: 'pending',
    checks: { passed: 128, running: 64, waiting: 32, failed: 16 },
    awaitingWorkflowApproval: false,
    pageUrl: `/pull-requests.html?pr=${number}`,
    url: `https://example.com/pull/${number}`,
  });
  const word = 'Running';
  const shown = mount(ItemPills, {
    target: row,
    props: {
      rows: [
        linkedRow('far', REPO, [pull(4243)], () => ({
          badge: { model: ciPillModel({ cls: 'none', glyph: '', word }) },
          label: word,
          said: word,
        })),
      ] as never,
      onopen: () => {},
    },
  });
  await document.fonts.ready;
  const pill = row.querySelector<HTMLElement>('.linked-pr');
  if (!pill) throw new Error('no pill drawn');
  const box = row.getBoundingClientRect();
  const own = pill.getBoundingClientRect();
  expect(own.left).toBeGreaterThanOrEqual(box.left);
  expect(own.right).toBeLessThanOrEqual(box.right);
  for (const part of [
    pill.querySelector('.linked-pr-number'),
    pill.querySelector('.ci-glyph'),
  ]) {
    const inner = part?.getBoundingClientRect();
    expect(inner?.right ?? 0).toBeLessThanOrEqual(own.right + 1);
  }
  const glyph = pill.querySelector<HTMLElement>('.ci-glyph');
  expect(
    (glyph?.scrollWidth ?? 0) - (glyph?.clientWidth ?? 0),
  ).toBeLessThanOrEqual(0);
  await unmount(shown);
});
