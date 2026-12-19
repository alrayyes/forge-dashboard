import { afterEach, expect, test } from 'vitest';
import { page } from 'vitest/browser';
import { type ClosingIssue, closingRow } from '#lib/closing-issues.js';
import { createTitleHover } from '#lib/title-hover.js';
import { createRowCells } from './index.js';
import { pullRow } from './pull-row-fixture.js';

// A lead word never stays at the end of a line while its number starts the
// next (#5888, #7990): "Closes #12" and "Refs #21" wrap together. The row is
// the real one, drawn by the pull request list under the app's stylesheet.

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
