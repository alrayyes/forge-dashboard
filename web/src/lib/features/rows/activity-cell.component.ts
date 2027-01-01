import axe from 'axe-core';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { linkedRow } from '#lib/linked-pull-requests.js';
import { listenTipFit } from '#lib/ui/tip-fit.js';
import { createTitleHover } from '#lib/ui/title-hover.js';
import { createRowCells, type IssuePart } from './index.js';
import { type One, opened, pullRow } from './pull-row-fixture.js';

// Pull requests, Bots and Issues rows show who it is from and one dated line in
// one narrow Activity cell (#5868). The rows are drawn by the page's own lists,
// under the app's stylesheet, inside the board that clips them. Moved from
// tests/activity-cell.spec.ts (#5931). What stays there needs the live page:
// the sort select dating the rows, and each page's own board around the tip.

const cells = createRowCells({
  ago: () => '6m ago',
  titleHover: createTitleHover(),
  prefetch: { enter: () => {}, leave: () => {} },
});

const LONG =
  'Keep the title wide: a long pull request title that has to be cut or wrapped somewhere along the row';

// The tip's times carry the year once they are from an earlier one, which is its
// widest. The clock is pinned past the rows' dates, so every run draws that tip,
// whatever the day (#9286). Only Date is faked: the draws wait on real frames.
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2027-03-01T12:00:00Z'));
});

const item = (number: number, author: string) => ({
  forge: 'alpha',
  repo: 'demo-owner/demo-repo',
  number,
  title: number === 1 ? LONG : `Row ${number}`,
  url: `https://example.com/${number}`,
  labels: [],
  author,
  authorUrl: 'https://example.com/someone',
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-02T00:00:00Z',
});

const pulls = (author: string, pills: One['row']['pills']) =>
  [1, 2, 3].map((n) =>
    pullRow(n, {
      title: item(n, author).title,
      item: item(n, author),
      chips: [],
      pills: n === 1 ? pills : [],
    }),
  );

const issue = (number: number): IssuePart<never> => ({
  kind: 'row',
  row: {
    rowKey: `alpha/demo-owner/demo-repo#${number}`,
    item: item(number, 'demo-user'),
    logoUrl: undefined,
    triggerId: `details-trigger-${number}`,
    detailsRef: {
      forge: 'alpha',
      repo: 'demo-owner/demo-repo',
      subject: 'issue',
      number,
    },
    pills: [],
    onOpen: () => opened.push(`Row ${number}`),
    onOpenLinked: () => {},
  },
});

const LISTS = ['Pull requests', 'Bots', 'Issues'] as const;
type List = (typeof LISTS)[number];

async function open(
  name: List,
  width: number,
  pills: One['row']['pills'] = [],
) {
  await page.viewport(width, 900);
  const wrap = document.body.appendChild(document.createElement('div'));
  wrap.className = 'wrap';
  const board = wrap.appendChild(document.createElement('section'));
  board.className = 'board';
  board.setAttribute('aria-label', `Open ${name.toLowerCase()}`);
  const head = board.appendChild(document.createElement('div'));
  head.className = 'board-head';
  head.appendChild(document.createElement('h1')).textContent = name;
  const region = board.appendChild(document.createElement('div'));
  region.className = 'list-region';
  const el = region
    .appendChild(document.createElement('div'))
    .appendChild(document.createElement('div'));
  el.id = name === 'Issues' ? 'issue-rows' : 'pr-rows';
  if (name === 'Issues') cells.issueList<never>(el).draw([1, 2, 3].map(issue));
  else
    cells
      .pullList<never>(el)
      .draw(pulls(name === 'Bots' ? 'dependabot[bot]' : 'demo-user', pills), {
        oneLine: el.getBoundingClientRect().width >= 1191,
        phone: width <= 760,
      });
  await document.fonts.ready;
  await new Promise((done) =>
    requestAnimationFrame(() => requestAnimationFrame(done)),
  );
  return [...el.querySelectorAll<HTMLElement>(':scope > .row')];
}

afterEach(async () => {
  // The pointer stays where the last test left it, over the next one's rows.
  await userEvent.unhover(document.body);
  opened.length = 0;
  cells.destroy();
  vi.useRealTimers();
  document.body.replaceChildren();
  document.documentElement.removeAttribute('data-theme');
});

const one = <E extends Element = HTMLElement>(
  within: Element,
  selector: string,
) => {
  const found = within.querySelector<E & HTMLElement>(selector);
  if (!found) throw new Error(`no ${selector}`);
  return found;
};
const shown = (el: Element) => el.checkVisibility();

for (const theme of ['light', 'dark'] as const) {
  for (const name of LISTS) {
    for (const width of [1280, 1920, 390]) {
      test(`${name}, ${theme}, ${width}px: one Activity cell, a two-line row, a wide title, axe is clean`, async () => {
        document.documentElement.setAttribute('data-theme', theme);
        const [first] = await open(name, width);

        // One cell, not an author and two dates.
        expect(first.querySelectorAll('.activity')).toHaveLength(1);
        expect(
          first.querySelectorAll('.created, .updated, .time-label'),
        ).toHaveLength(0);
        expect(first.querySelectorAll('.activity time')).toHaveLength(1);
        expect(first.querySelectorAll('.activity .author-link')).toHaveLength(
          1,
        );

        expect(
          document.documentElement.scrollWidth - window.innerWidth,
        ).toBeLessThanOrEqual(0);
        const activity = one(first, '.activity');
        if (width >= 1280) {
          // The cell is 138px, the title keeps what the two dates gave back.
          // The 1400px page cap (#6144) leaves a pull request title 514px at
          // 1920, against 346px at 1280.
          const cell = activity.getBoundingClientRect().width;
          expect(cell).toBeGreaterThanOrEqual(134);
          expect(cell).toBeLessThanOrEqual(138);
          expect(
            one(first, '.title-cell').getBoundingClientRect().width,
          ).toBeGreaterThanOrEqual(width === 1920 ? 500 : 300);
          // Two lines of content, not three.
          expect(first.getBoundingClientRect().height).toBeLessThanOrEqual(80);
        } else {
          // The phone card keeps the cell in its meta line.
          expect(shown(activity)).toBe(true);
        }

        const results = await axe.run(document.body, {
          runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'],
        });
        expect(results.violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
      });
    }
  }
}

test('a bot shows a bot tag, and the link is named by the visible name', async () => {
  const [first] = await open('Bots', 1280);
  const link = one(first, '.author-link');
  expect(link.textContent).toContain('dependabot');
  expect(link.textContent).not.toContain('[bot]');
  expect(one(link, '.bot-tag').textContent?.trim()).toBe('bot');
  expect(link.hasAttribute('aria-label')).toBe(false);
  await expect.element(link).toHaveAccessibleName('dependabot bot');
});

for (const name of LISTS) {
  test(`${name}: the date's tip gives both exact times, by keyboard and by hover, and Escape dismisses it`, async () => {
    const [first] = await open(name, 1280);
    const host = one(first, '.when-tip-host');
    const tip = one(host, '.when-tip');
    const visible = (is: boolean) => expect.poll(() => shown(tip)).toBe(is);
    await visible(false);

    // Keyboard: Tab from the author link reaches the date.
    one(first, '.author-link').focus();
    await userEvent.tab();
    expect(document.activeElement).toBe(host);
    await visible(true);
    expect(tip.textContent).toContain('Opened');
    expect(tip.textContent).toContain('Updated');
    await userEvent.keyboard('{Escape}');
    await visible(false);
    expect(document.activeElement).toBe(host);

    // Hover, with the pointer able to move onto the tip itself.
    host.blur();
    await userEvent.hover(host);
    await visible(true);
    await userEvent.hover(tip);
    await visible(true);
    await userEvent.keyboard('{Escape}');
    await visible(false);

    // No row dialog was asked for under the pointer or the key.
    expect(opened).toEqual([]);
  });
}

// The board clips what spills past its edge, and the last row of a list sits on
// that edge: a tip opening downward was cut off there (WCAG 1.4.13).
for (const name of LISTS) {
  for (const width of [1280, 1920, 390]) {
    for (const which of ['first', 'last'] as const) {
      for (const how of ['hover', 'keyboard'] as const) {
        test(`${name} at ${width}px: the ${which} row's date tip is whole and hit-testable by ${how}`, async () => {
          const rows = await open(name, width);
          const row = rows[which === 'first' ? 0 : rows.length - 1];
          const host = one(row, '.when-tip-host');
          const tip = one(host, '.when-tip');
          host.scrollIntoView({ block: 'nearest', behavior: 'instant' });
          if (how === 'hover') {
            await userEvent.hover(host);
          } else {
            one(row, '.author-link').focus();
            await userEvent.tab();
            expect(document.activeElement).toBe(host);
          }
          await expect.poll(() => shown(tip)).toBe(true);
          expect(tip.textContent).toContain('2026');

          const r = tip.getBoundingClientRect();
          const board = one(
            document.body,
            'section.board',
          ).getBoundingClientRect();
          expect(r.top).toBeGreaterThanOrEqual(board.top - 0.5);
          expect(r.bottom).toBeLessThanOrEqual(board.bottom + 0.5);
          expect(r.left).toBeGreaterThanOrEqual(board.left - 0.5);
          expect(r.right).toBeLessThanOrEqual(board.right + 0.5);
          const hits = [0.05, 0.5, 0.95].flatMap((fx) =>
            [0.1, 0.5, 0.9].map((fy) => {
              const at = document.elementFromPoint(
                r.left + r.width * fx,
                r.top + r.height * fy,
              );
              return !!at && (at === tip || tip.contains(at));
            }),
          );
          expect(hits).toEqual(Array(9).fill(true));
        });
      }
    }
  }
}

// One move of the real pointer to a point of the page.
const pointAt = (x: number, y: number) => {
  const from = document.body.getBoundingClientRect();
  return userEvent.hover(document.body, {
    position: { x: x - from.left, y: y - from.top },
    force: true,
  });
};

// The tip opens above its date with a gap between them, and a pointer that is
// moved slowly stands in the gap on its way (WCAG 1.4.13, #9293).
test('a pointer moved slowly from a date to its tip keeps the tip open', async () => {
  const [first] = await open('Issues', 1280);
  const host = one(first, '.when-tip-host');
  const tip = one(host, '.when-tip');
  await userEvent.hover(host);
  await expect.poll(() => shown(tip)).toBe(true);

  const from = host.getBoundingClientRect();
  const to = tip.getBoundingClientRect();
  const x = from.left + from.width / 2;
  for (let y = from.top + from.height / 2; y > to.bottom - 4; y -= 2) {
    await pointAt(x, y);
    expect(shown(tip), `at ${from.top - y}px above the date`).toBe(true);
  }
  expect(host.matches(':hover')).toBe(true);
  await userEvent.keyboard('{Escape}');
  await expect.poll(() => shown(tip)).toBe(false);
});

const sideways = (tip: Element) => {
  const r = tip.getBoundingClientRect();
  const board = one(document.body, 'section.board').getBoundingClientRect();
  return { pastLeft: board.left - r.left, pastRight: r.right - board.right };
};

// A number pill's tip is shown by CSS alone under a mouse (#9294).
test('the tip of a number pill hovered at 390px ends inside the board', async () => {
  const stop = listenTipFit();
  try {
    const linked = [101, 102, 103].map((number) => ({
      forge: 'alpha',
      repo: 'demo-owner/demo-repo',
      number,
      title: 'A linked item with a title long enough for the widest tip',
      draft: false,
      pageUrl: `/pull-requests.html?pr=alpha/demo-owner/demo-repo/${number}`,
      ci: 'none' as const,
      checks: { passed: 0, running: 0, waiting: 0, failed: 0 },
      awaitingWorkflowApproval: false,
    }));
    const [row] = await open('Pull requests', 390, [
      linkedRow(
        'row',
        'demo-owner/demo-repo',
        linked,
        () => null,
        'closes',
      ) as unknown as One['row']['pills'][number],
    ]);
    const hosts = [...row.querySelectorAll<HTMLElement>('.ref-host')];
    expect(hosts).toHaveLength(3);
    for (const host of hosts) {
      const tip = one(host, '.pill-tip');
      await userEvent.hover(one(host, '.linked-pr'));
      await expect.poll(() => shown(tip)).toBe(true);
      expect(sideways(tip).pastRight, host.textContent ?? '').toBeLessThan(0.5);
      expect(sideways(tip).pastLeft, host.textContent ?? '').toBeLessThan(0.5);
    }
  } finally {
    stop();
  }
});

// Escape closes it under the mouse too (WCAG 1.4.13, dismissible, #9298).
test('Escape closes a number tip opened by hover, until the pointer comes back', async () => {
  const stop = listenTipFit();
  try {
    const linked = [101].map((number) => ({
      forge: 'alpha',
      repo: 'demo-owner/demo-repo',
      number,
      title: 'A linked item',
      draft: false,
      pageUrl: `/pull-requests.html?pr=alpha/demo-owner/demo-repo/${number}`,
      ci: 'none' as const,
      checks: { passed: 0, running: 0, waiting: 0, failed: 0 },
      awaitingWorkflowApproval: false,
    }));
    const [row] = await open('Pull requests', 1280, [
      linkedRow(
        'row',
        'demo-owner/demo-repo',
        linked,
        () => null,
        'closes',
      ) as unknown as One['row']['pills'][number],
    ]);
    const host = one(row, '.ref-host');
    const pill = one(host, '.linked-pr');
    const tip = one(host, '.pill-tip');

    // With no tip open, the press is left for whoever else wants it.
    const idle = new KeyboardEvent('keydown', {
      key: 'Escape',
      bubbles: true,
      cancelable: true,
    });
    document.body.dispatchEvent(idle);
    expect(idle.defaultPrevented).toBe(false);

    await userEvent.hover(pill);
    await expect.poll(() => shown(tip)).toBe(true);
    const pressed: boolean[] = [];
    const heard = (e: KeyboardEvent) => pressed.push(e.defaultPrevented);
    document.addEventListener('keydown', heard);
    try {
      await userEvent.keyboard('{Escape}');
      await expect.poll(() => shown(tip)).toBe(false);
      expect(host.matches(':hover')).toBe(true);
      // The first press only closes the tip; the next goes on as usual.
      await userEvent.keyboard('{Escape}');
    } finally {
      document.removeEventListener('keydown', heard);
    }
    expect(pressed).toEqual([false]);

    await userEvent.unhover(pill);
    await userEvent.hover(pill);
    await expect.poll(() => shown(tip)).toBe(true);
  } finally {
    stop();
  }
});

test('a date tip left open is placed again when the window widens', async () => {
  const stop = listenTipFit();
  try {
    const [first] = await open('Issues', 390);
    const host = one(first, '.when-tip-host');
    const tip = one(host, '.when-tip');
    one(first, '.author-link').focus();
    await userEvent.tab();
    expect(document.activeElement).toBe(host);
    await expect.poll(() => shown(tip)).toBe(true);

    await page.viewport(1280, 900);
    await expect.poll(() => sideways(tip).pastRight).toBeLessThan(0.5);
    expect(sideways(tip).pastLeft).toBeLessThan(0.5);
  } finally {
    stop();
  }
});
