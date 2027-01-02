import axe from 'axe-core';
import { afterEach, expect, test } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import '../../../style.css';
import { createTitleHover } from '#lib/ui/title-hover.js';
import { createRowCells } from './index.js';
import { type Over, opened, type Part, pullRow } from './pull-row-fixture.js';

// A stacked row names its repository after its step number, as a single row
// does: the stack's header scrolls out of view in a long stack. Drawn under the
// app's stylesheet, since the line, the ellipsis and the contrast are layout.

const SHORT = 'demo-owner/demo-repo';
const LONG =
  'demo-organisation-with-a-long-name/payments-gateway-integration-service-and-its-helpers';

const all: ReturnType<typeof createRowCells>[] = [];

afterEach(() => {
  for (const cells of all.splice(0)) cells.destroy();
  document.body.replaceChildren();
  document.documentElement.removeAttribute('data-theme');
  opened.length = 0;
});

const member = (position: number, repo: string, over: Over = {}) => {
  const row = pullRow(position, over);
  Object.assign(row.row.item, {
    repo,
    baseBranch: position === 1 ? 'main' : `step-${position - 1}`,
    stack: { position, size: 2, id: 's', members: [], state: 'success' },
  });
  return { ...row, matched: position !== 2 };
};

async function draw(width: number, repo: string, over: Over = {}) {
  await page.viewport(width, 900);
  const cells = createRowCells({
    ago: () => 'just now',
    titleHover: createTitleHover(),
    prefetch: { enter: () => {}, leave: () => {} },
  });
  all.push(cells);
  const main = document.body.appendChild(document.createElement('main'));
  main.className = 'wrap';
  const region = main.appendChild(document.createElement('div'));
  region.className = 'list-region';
  const list = region
    .appendChild(document.createElement('div'))
    .appendChild(document.createElement('div'));
  list.id = 'pr-rows';
  const stack: Part = {
    kind: 'stack',
    members: [member(1, repo, over), member(2, repo, over)],
  };
  cells
    .pullList<never>(list)
    .draw([stack], { oneLine: width >= 1280, phone: width <= 760 });
  await document.fonts.ready;
  return [...list.querySelectorAll<HTMLElement>('.row')];
}

const part = (row: HTMLElement, selector: string) =>
  row.querySelector(selector) as HTMLElement;

const sideways = () => {
  const root = document.documentElement;
  return root.scrollWidth - root.clientWidth;
};

for (const width of [390, 768, 1024, 1280]) {
  test(`a stacked row names its repository beside its step at ${width}px`, async () => {
    for (const row of await draw(width, SHORT)) {
      const step = part(row, '.stack-step').getBoundingClientRect();
      const name = part(row, '.repo-name').getBoundingClientRect();
      expect(name.width).toBeGreaterThan(50);
      expect(name.left).toBeGreaterThanOrEqual(step.right);
      // One line: the name's middle falls within the number's height.
      const middle = name.top + name.height / 2;
      expect(middle).toBeGreaterThan(step.top);
      expect(middle).toBeLessThan(step.bottom);
    }
    expect(sideways()).toBe(0);
  });

  test(`a long name is cut, says itself on hover and passes a click on at ${width}px`, async () => {
    const [row] = await draw(width, LONG);
    const name = part(row, '.repo-name');

    expect(name.scrollWidth).toBeGreaterThan(name.clientWidth);
    expect(getComputedStyle(name).textOverflow).toBe('ellipsis');
    await expect.poll(() => name.getAttribute('title')).toBe(LONG);
    expect(sideways()).toBe(0);
    await userEvent.click(name);
    expect(opened).toEqual(['Pull 1']);
  });
}

test('each stacked row says its step and its repository once', async () => {
  const rows = await draw(1280, SHORT);

  for (const [i, row] of rows.entries()) {
    expect(row.textContent?.split(SHORT)).toHaveLength(2);
    expect(part(row, '.stack-step .sr-only').textContent?.trim()).toBe(
      `Step ${i + 1} of 2`,
    );
    expect(
      part(row, '.repo-name').closest('[aria-hidden], .sr-only'),
    ).toBeNull();
  }
});

test('a list that leaves the repository out leaves it off stacked rows too', async () => {
  const fields = {
    forge: true,
    repo: false,
    logo: true,
    author: true,
    milestone: true,
  };

  for (const row of await draw(1280, SHORT, { fields })) {
    expect(row.querySelector('.repo-name')).toBeNull();
    expect(row.querySelector('.stack-step')).not.toBeNull();
  }
});

for (const theme of ['light', 'dark']) {
  test(`stacked rows, one of them dimmed, pass axe in ${theme}`, async () => {
    document.documentElement.dataset.theme = theme;
    const rows = await draw(1280, SHORT);
    expect(rows[1].classList).toContain('stack-dim');

    const found = await axe.run(document.body, {
      runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'],
    });

    expect(found.violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
  });
}
