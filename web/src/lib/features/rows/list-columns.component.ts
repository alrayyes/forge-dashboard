import axe from 'axe-core';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { page } from 'vitest/browser';
import { fitOwnColumns } from '#lib/own-columns-fit.js';
import { createTitleHover } from '#lib/title-hover.js';
import { ciPillModel } from '#lib/ui/ci-pill-model.js';
import {
  armedRowChip,
  autoMergeChip,
  buildWaitChip,
  type Chip,
  mergeWaitChip,
} from '#lib/wait-chip.js';
import { createRowCells, type PullPart } from './index.js';

// The pull request list is one grid and every row a subgrid of it, so a column
// is sized once for all rows: author, dates, check pill, comment pill and
// action start at the same x whatever a row holds (#5006), and a row with an
// empty column gives its room to the others (#5126). The rows are drawn by the
// page's own row component, under the app's stylesheet, in a Chromium frame the
// width of each list. Moved from tests/pr-list-columns.spec.ts (#5931). What
// stays there needs the live page: the stream, the page's own height record,
// the font that arrives late and the list resized.

const cells = createRowCells({
  ago: (iso) => `at ${iso.slice(8, 10)}`,
  titleHover: createTitleHover(),
  prefetch: { enter: () => {}, leave: () => {} },
});

type One = Extract<PullPart<never>, { kind: 'row' }>;
type Built = One['built'];
type Props = One['row'];

const COMMENTS = { reviewComments: 4, unresolvedThreads: 1 };
const LABELS = [
  { name: 'bug', color: 'd73a4a' },
  { name: 'needs-review', color: 'fbca04' },
];
const REPO = 'example-org/api-gateway';

type Counts = {
  passed: number;
  running: number;
  waiting: number;
  failed: number;
  skipped?: number;
};
const SUCCESS: Counts = { passed: 13, running: 0, waiting: 0, failed: 0 };
const RUNNING: Counts = { passed: 4, running: 2, waiting: 0, failed: 0 };
// A pill with more counts than the 10.25rem slot holds.
const LONG_PILL: Counts = {
  passed: 128,
  running: 17,
  waiting: 12,
  failed: 23,
  skipped: 9,
};

const WORDS = { success: 'Passed', pending: 'Running', failure: 'Failed' };

const button = (label: string) => {
  const b = document.createElement('button');
  b.className = 'row-action';
  b.textContent = label;
  return b;
};

interface Spec {
  title?: string;
  repo?: string;
  forge?: string;
  author?: string;
  labels?: typeof LABELS;
  ci?: 'success' | 'pending' | 'failure';
  counts?: Counts;
  comments?: boolean;
  conflicting?: boolean;
  actions?: 'merge' | 'none' | 'close' | 'update' | 'dependabot' | 'renovate';
  wait?: 'armed' | 'offered';
  release?: boolean;
}

function pr(number: number, title: string, spec: Spec = {}): One {
  const ci = spec.ci ?? 'success';
  const counts = spec.counts ?? (ci === 'pending' ? RUNNING : SUCCESS);
  const repo = spec.repo ?? REPO;
  const forge = spec.forge ?? 'alpha';
  const actions = spec.actions ?? 'merge';
  const bot = spec.author?.endsWith('[bot]') ?? false;
  const item = {
    forge,
    repo,
    number,
    title,
    url: `https://example.com/pull/${number}`,
    labels: spec.labels ?? [],
    author: spec.author ?? 'demo-user',
    authorUrl: `https://example.com/${spec.author ?? 'demo-user'}`,
    createdAt: new Date(Date.now() - 86_400_000).toISOString(),
    updatedAt: new Date(Date.now() - number * 1000).toISOString(),
    behind: actions === 'update' || actions === 'dependabot',
  };
  const open = (kind: 'merge') => ({
    kind: 'open' as const,
    id: `merge-${number}-${kind}`,
    press: () => {},
  });
  const offers: Partial<Props> = {};
  const built: Partial<Built> = { actions: [] };
  if (spec.wait) {
    const chip: Chip =
      spec.wait === 'armed'
        ? armedRowChip(
            autoMergeChip({
              state: 'waiting',
              code: 'checks_pending',
              message: 'Auto-merge is waiting for the checks to finish.',
              draft: false,
              forge,
            }) as Chip,
          )
        : mergeWaitChip('ci');
    built.wait = buildWaitChip(chip, {
      source: 'auto-merge',
      subject: `${repo}#${number}`,
      tipId: `wait-chip-tip-${number}`,
    });
    offers.mergeAction = { kind: 'wait', words: 'Waiting for CI' };
    built.actions = [button('Close')];
    offers.autoMerge = {
      on: spec.wait === 'armed',
      busy: false,
      press: () => {},
    };
    offers.armed = spec.wait === 'armed';
  } else if (actions === 'merge') {
    offers.mergeAction = open('merge');
    built.actions = [button('Close')];
  } else if (actions === 'close') {
    offers.close = { kind: 'open', id: `close-${number}`, press: () => {} };
  } else if (actions === 'update') {
    offers.mergeAction = open('merge');
    offers.update = { kind: 'open', press: () => {} };
    built.actions = [button('Close')];
  } else if (actions === 'dependabot') {
    offers.mergeAction = open('merge');
    offers.dependabot = {
      kind: 'split',
      main: {
        kind: 'open',
        action: 'rebase',
        id: `rebase-${number}`,
        label: 'Rebase',
        press: () => {},
      },
      recreate: {
        kind: 'open',
        action: 'recreate',
        id: `recreate-${number}`,
        label: 'Recreate',
        press: () => {},
      },
      toggleId: `toggle-${number}`,
      menuId: `menu-${number}`,
      open: false,
      toggle: () => {},
    };
    built.actions = [button('Close')];
  } else if (actions === 'renovate') {
    offers.mergeAction = open('merge');
    offers.renovate = {
      label: 'Cancel rebase',
      pending: true,
      press: () => {},
    };
    built.actions = [button('Close')];
  }
  const merge = {
    status: spec.wait
      ? 'blocked'
      : spec.conflicting
        ? 'conflicting'
        : 'mergeable',
    ci,
    conflict: spec.conflicting ? { confirmed: true } : {},
    earlier: '',
  };
  return {
    kind: 'row',
    row: {
      rowKey: `${forge}/${repo}#${number}`,
      item,
      logoUrl: undefined,
      triggerId: `details-trigger-${number}`,
      activeLabel: '',
      detailsRef: { forge, repo, subject: 'pull-request', number },
      pills: [],
      release: spec.release ?? false,
      armed: false,
      blockedReason: null,
      closeLock: null,
      queue: null,
      mergeAction: null,
      autoMerge: null,
      close: null,
      renovate: null,
      renovateFix: null,
      dependabot: null,
      dependabotFix: null,
      update: null,
      chips: bot ? [{ name: 'dependency', label: 'Dependencies' }] : [],
      status: null,
      stack: null,
      ci: {
        model: ciPillModel({
          cls: ci,
          glyph: ci,
          word: WORDS[ci],
          counts,
        }),
        id: `pipeline-trigger-${number}`,
        onopen: () => {},
      },
      merge,
      review: {
        item: spec.comments ? COMMENTS : { reviewComments: 0 },
        triggerId: `review-pill-${number}`,
        onOpen: () => {},
      },
      onOpen: () => {},
      onLabelClick: () => {},
      onOpenLinked: () => {},
      ...offers,
    },
    built: { wait: null, leading: [], fix: null, ...built } as Built,
    drawn: () => {},
  };
}

// The pull request list's rows, as the page's own list e2e drew them.
const OFFERED = { ci: 'pending', wait: 'offered' } as const;
const ROWS = [
  pr(1, 'Plain row'),
  pr(2, 'Long check pill', {
    ci: 'failure',
    counts: LONG_PILL,
    comments: true,
  }),
  pr(3, 'Waiting chip', OFFERED),
  pr(4, 'Waiting chip with comments', { ...OFFERED, comments: true }),
  pr(5, 'Armed chip', { ci: 'pending', wait: 'armed' }),
  pr(6, 'Labels and comments', { labels: LABELS, comments: true }),
  pr(7, 'Update branch beside Merge', { actions: 'update' }),
  pr(8, 'Conflicting with comments', { conflicting: true, comments: true }),
  pr(9, 'No action', {
    ci: 'failure',
    counts: { passed: 8, running: 0, waiting: 0, failed: 3 },
    actions: 'close',
  }),
  pr(
    10,
    'fix(parser): handle nested lists with mixed indentation and a very long title that has to be cut somewhere along the row',
    { author: 'a-very-long-author-name-indeed', comments: true },
  ),
];

const bot = { kind: 'dependency' };
const BOT_ROWS = [
  pr(30, 'Dependabot behind', {
    author: 'dependabot[bot]',
    actions: 'dependabot',
  }),
  pr(31, 'Renovate rebase requested', {
    author: 'renovate[bot]',
    actions: 'renovate',
  }),
  pr(32, 'Dependabot with comments', {
    author: 'dependabot[bot]',
    actions: 'dependabot',
    comments: true,
  }),
  pr(33, 'Renovate with a long pill', {
    author: 'renovate[bot]',
    actions: 'renovate',
    ci: 'failure',
    counts: LONG_PILL,
    comments: true,
  }),
  pr(34, 'Plain bot row', { author: 'renovate[bot]' }),
  pr(35, 'Another plain bot row', {
    author: 'dependabot[bot]',
    comments: true,
  }),
];
void bot;

const release = { author: 'release-please[bot]', release: true };
const RELEASE_ROWS = [
  pr(40, 'chore(main): release 9.140.0', { ...release, ...OFFERED }),
  pr(41, 'chore(main): release 2.3.1', {
    ...release,
    ci: 'pending',
    wait: 'armed',
    repo: 'example-org/web',
    counts: { passed: 21, running: 9, waiting: 4, failed: 0, skipped: 3 },
  }),
];

// A row with nothing in the comments column or the action column gives that
// room back (#5126).
const LONG_TITLE =
  'fix(parser): handle nested lists with mixed indentation, trailing whitespace, tabs and unicode bullets. ' +
  'A title this long is far too long for any row to show on one line, so it has to wrap before it is cut. '
    .repeat(4)
    .trim();
const EMPTY_ROWS = [
  pr(54, 'Full', { comments: true }),
  pr(50, 'Action only'),
  pr(51, 'Comments only', { comments: true, actions: 'none' }),
  pr(52, 'Bare', { actions: 'none' }),
  pr(53, 'Bare, long repository name', {
    actions: 'none',
    repo: 'example-organisation/payments-gateway',
  }),
  pr(55, LONG_TITLE, { actions: 'none' }),
  // The one row of another forge keeps the forge pill on every row (#5857).
  pr(56, 'Another bare row', {
    actions: 'none',
    repo: 'example-org/web',
    forge: 'beta',
  }),
];
const LONG_PILL_ROWS = [
  pr(60, 'Bare, short pill', { actions: 'none' }),
  pr(61, 'Bare, long pill', {
    actions: 'none',
    ci: 'failure',
    counts: LONG_PILL,
  }),
  pr(62, 'Action only, short pill'),
  pr(63, 'Action only, long pill', {
    actions: 'close',
    ci: 'failure',
    counts: LONG_PILL,
  }),
  pr(64, 'Comments only, short pill', { comments: true, actions: 'none' }),
  pr(65, 'Comments only, long pill', {
    comments: true,
    actions: 'none',
    ci: 'failure',
    counts: LONG_PILL,
  }),
];

// The list as the page puts it: in the wrap, whose width follows the window's,
// and the region's one box the list's own width is asked of, so the grid can
// query it.
async function open(width: number, rows: PullPart<never>[]) {
  await page.viewport(width, 1200);
  const wrap = document.body.appendChild(document.createElement('div'));
  wrap.className = 'wrap';
  const region = wrap.appendChild(document.createElement('div'));
  region.className = 'list-region';
  const box = region.appendChild(document.createElement('div'));
  const el = box.appendChild(document.createElement('div'));
  el.id = 'pr-rows';
  const list = cells.pullList<never>(el);
  const wide = box.getBoundingClientRect().width >= 1191;
  list.draw(rows, { oneLine: wide, phone: false });
  // The page measures the repository names once its fonts are in.
  await document.fonts.ready;
  await new Promise((done) =>
    requestAnimationFrame(() => requestAnimationFrame(done)),
  );
  fitOwnColumns(el);
  await new Promise((done) => requestAnimationFrame(done));
  return el;
}

const CELLS = {
  author: '.author',
  activity: '.activity',
  'check pill': '.ci-pill',
  'comment pill': '.status-flags',
  action: '.row-action-bar',
};

interface Row {
  title: string;
  group: string;
  titleWidth: number;
  lefts: Record<string, number>;
  boxes: { name: string; l: number; r: number; t: number; b: number }[];
}

const LINES =
  '.status-cell-armed, .title-cell > .status-area, .status-cell > .wait-slot > *, .status-cell > .status-area, .status-cell > .auto-merge-status, .status-cell > .approve-link, .status-cell > .row-lock-cue';

function measure(list: HTMLElement): Row[] {
  return [...list.querySelectorAll<HTMLElement>('.row')].map((r) => {
    const rowBox = r.getBoundingClientRect();
    const lefts: Record<string, number> = {};
    for (const [name, selector] of Object.entries(CELLS)) {
      const box = r.querySelector(selector)?.getBoundingClientRect();
      if (box && box.width > 0) lefts[name] = box.left;
    }
    // What a person sees side by side. None of them may cover another.
    const boxes = [
      '.repo',
      '.title-cell',
      '.author',
      '.activity-when',
      '.ci-pill',
      '.wait-chip',
      '.status-flags .review-pill',
      '.status-flags .merge-pill',
      '.row-action-bar .row-action',
      '.go',
    ].flatMap((selector) =>
      Array.from(r.querySelectorAll(selector))
        .map((e) => e.getBoundingClientRect())
        .filter((b) => b.width > 0 && b.height > 0)
        .map((b) => ({
          name: selector,
          l: b.left - rowBox.left,
          r: b.right - rowBox.left,
          t: b.top - rowBox.top,
          b: b.bottom - rowBox.top,
        })),
    );
    const flags = !!r.querySelector('.status-cell > .status-flags');
    const action = !!r.querySelector('.status-cell > .row-action-bar > *');
    return {
      // Rows share columns when they fill the same ones (#5126).
      group:
        r.querySelector(LINES) || (flags && action)
          ? 'shared'
          : `flags ${flags}, action ${action}`,
      title: (r.querySelector('.title-text')?.textContent ?? '')
        .slice(0, 30)
        .replace(/^#\d+ /, ''),
      titleWidth: r.querySelector('.title-cell')?.clientWidth ?? 0,
      lefts,
      boxes,
    };
  });
}

function misaligned(rows: Row[]): string[] {
  return Object.keys(CELLS).flatMap((name) =>
    [...new Set(rows.map((r) => r.group))].flatMap((group) => {
      const have = rows.filter((r) => r.group === group && name in r.lefts);
      return have
        .filter((r) => Math.abs(r.lefts[name] - have[0].lefts[name]) > 0.5)
        .map(
          (r) =>
            `${r.title}: ${name} ${r.lefts[name]} ${have[0].lefts[name]} (${group})`,
        );
    }),
  );
}

function overlaps(rows: Row[]): string[] {
  return rows.flatMap((row) =>
    row.boxes.flatMap((a, i) =>
      row.boxes
        .slice(i + 1)
        .filter(
          (b) =>
            a.l < b.r - 0.5 &&
            b.l < a.r - 0.5 &&
            a.t < b.b - 0.5 &&
            b.t < a.b - 0.5,
        )
        .map((b) => `${row.title}: ${a.name} covers ${b.name}`),
    ),
  );
}

const named = (rows: Row[], title: string) => {
  const row = rows.find((r) => r.title === title);
  if (!row) throw new Error(`no row titled ${title}`);
  return row;
};

const clean = async () =>
  (
    await axe.run(document.body, {
      runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'],
    })
  ).violations.map((v) => `${v.id}: ${v.help}`);

const sideways = (list: HTMLElement) =>
  [document.documentElement, list].map((e) => e.scrollWidth - e.clientWidth);

beforeEach(() => {
  document.documentElement.removeAttribute('data-theme');
});

afterEach(() => {
  cells.destroy();
  document.body.replaceChildren();
  document.documentElement.removeAttribute('data-theme');
});

const LISTS = [
  { list: 'pull requests', rows: () => ROWS },
  { list: 'bots', rows: () => BOT_ROWS },
];

for (const theme of ['light', 'dark'] as const) {
  for (const { list: name, rows } of LISTS) {
    for (const width of [1253, 1280, 1503, 1920]) {
      test(`${name}, ${theme}, ${width}px: columns line up, nothing overlaps or scrolls, titles keep 200px, axe is clean`, async () => {
        document.documentElement.setAttribute('data-theme', theme);
        const list = await open(width, rows());
        // The wide layout is on, and every cell is on more than one row.
        expect(getComputedStyle(list).display).toBe('grid');
        const measured = measure(list);
        for (const cell of Object.keys(CELLS))
          expect(
            measured.filter((r) => cell in r.lefts).length,
            cell,
          ).toBeGreaterThan(2);
        expect(misaligned(measured)).toEqual([]);
        expect(overlaps(measured)).toEqual([]);
        expect(sideways(list).every((n) => n <= 0)).toBe(true);
        for (const r of measured)
          expect(r.titleWidth, r.title).toBeGreaterThanOrEqual(200);
        expect(await clean()).toEqual([]);
      });
    }
  }
}

// The Releases page draws the same rows, with the version under the title. The
// shape that gave it away: one release running with a waiting chip beside
// the Auto-merge switch off, the next with more counts and the toggle on, so
// each row sized its own status area and the author and dates sat at different
// x on each.
for (const theme of ['light', 'dark'] as const) {
  for (const width of [1280, 1720, 1920]) {
    test(`releases line up with differing status areas, ${theme}, ${width}px`, async () => {
      document.documentElement.setAttribute('data-theme', theme);
      const list = await open(width, RELEASE_ROWS);
      // Both halves of the shape are drawn, or equal columns prove nothing.
      expect(list.querySelectorAll('.wait-chip')).toHaveLength(2);
      const buttons = [...list.querySelectorAll('.row-action')].map(
        (b) => b.textContent,
      );
      // One name for both states, told apart by aria-checked (#6458).
      expect(buttons.filter((t) => t?.includes('Auto-merge'))).toHaveLength(2);
      expect(
        [...list.querySelectorAll('[role="switch"]')].map((b) =>
          b.getAttribute('aria-checked'),
        ),
      ).toEqual(['false', 'true']);

      const measured = measure(list);
      expect(misaligned(measured)).toEqual([]);
      for (const cell of ['author', 'activity', 'check pill'])
        expect(measured.filter((r) => cell in r.lefts).length, cell).toBe(2);
      expect(overlaps(measured)).toEqual([]);
      expect(sideways(list).every((n) => n <= 0)).toBe(true);
      for (const r of measured)
        expect(r.titleWidth, r.title).toBeGreaterThanOrEqual(200);
      expect(await clean()).toEqual([]);
    });
  }
}

// A stack nests its rows in a list, and they still share the list's columns.
for (const width of [1280, 1920]) {
  test(`stacked rows keep the list's columns, ${width}px`, async () => {
    const member = (one: One, depth: number) => ({
      row: one.row,
      built: one.built,
      drawn: one.drawn,
      depth,
      matched: true,
    });
    const stacked = (...rows: One[]): PullPart<never> => ({
      kind: 'stack',
      members: rows.map(member),
    });
    const list = await open(width, [
      pr(20, 'Not stacked', { comments: true }),
      stacked(
        pr(21, 'Bottom of the stack', { counts: LONG_PILL, ci: 'failure' }),
        pr(22, 'Top of the stack', { comments: true }),
      ),
      pr(23, 'Another repository', { ...OFFERED, repo: 'example-org/web' }),
    ]);
    expect(list.querySelectorAll('.stack-member > .row')).toHaveLength(2);
    const measured = measure(list);
    expect(misaligned(measured)).toEqual([]);
    expect(overlaps(measured)).toEqual([]);
  });
}

for (const width of [1280, 1920]) {
  test(`rows with empty columns, ${width}px: each empty column gives its room to the columns before it`, async () => {
    const rows = measure(await open(width, EMPTY_ROWS));
    const by = (title: string) => named(rows, title);
    const full = by('Full');
    const arrow = (r: Row) => r.boxes.find((b) => b.name === '.go')?.r ?? 0;
    // Same arrow on every row, and the author sits closer to it as columns
    // empty: no comments frees the 120px column, no action the 144px one.
    for (const r of rows) expect(arrow(r), r.title).toBeCloseTo(arrow(full), 0);
    expect(by('Action only').lefts.author).toBeGreaterThan(
      full.lefts.author + 40,
    );
    expect(by('Comments only').lefts.author).toBeGreaterThan(
      full.lefts.author + 130,
    );
    expect(by('Bare').lefts.author).toBeGreaterThan(
      by('Action only').lefts.author + 100,
    );
    expect(by('Bare').lefts.author).toBeGreaterThan(
      by('Comments only').lefts.author + 100,
    );
  });

  test(`rows with empty columns, ${width}px: rows that fill the same columns line up and show their repository whole`, async () => {
    const list = await open(width, EMPTY_ROWS);
    expect(misaligned(measure(list))).toEqual([]);
    // At 1280px a row that keeps the list's tracks has no room to give its
    // repository: it fills both columns, or spans them with a line of its own.
    // Nor has a row whose title is down to the 200px it keeps. From 1920px
    // every row has room. The rows left out are named, so a layout change
    // can't quietly empty the check.
    const names = [...list.querySelectorAll<HTMLElement>('.row')].map((r) => {
      const name = r.querySelector('.repo-name') as HTMLElement;
      const skipped =
        width < 1920 &&
        ((r.querySelector('.title-cell')?.clientWidth ?? 0) <= 200 ||
          !!r.querySelector(LINES) ||
          (!!r.querySelector('.status-cell > .status-flags') &&
            !!r.querySelector('.status-cell > .row-action-bar > *')));
      return {
        title: (r.querySelector('.title-text')?.textContent ?? '')
          .slice(0, 30)
          .replace(/^#\d+ /, ''),
        skipped,
        cut: name.scrollWidth > name.clientWidth,
      };
    });
    expect(names.filter((n) => n.skipped).map((n) => n.title)).toEqual(
      width >= 1920 ? [] : ['Full', 'Action only'],
    );
    expect(names.filter((n) => !n.skipped && n.cut)).toEqual([]);
    expect(
      measure(list).filter((r) => r.group === 'flags false, action false')
        .length,
    ).toBeGreaterThan(2);
  });

  test(`rows with empty columns, ${width}px: a title too long for its row wraps to a second line before it is cut`, async () => {
    const list = await open(width, EMPTY_ROWS);
    const text = [...list.querySelectorAll<HTMLElement>('.row')]
      .find((r) => r.textContent?.includes('fix(parser)'))
      ?.querySelector('.title-text') as HTMLElement;
    const one = list.querySelector('.row .title-text') as HTMLElement;
    const lines = text.clientHeight / one.getBoundingClientRect().height;
    expect(lines).toBeGreaterThan(1.5);
    expect(lines).toBeLessThan(2.5);
    expect(text.getAttribute('title')).toBe(LONG_TITLE);
    const measured = measure(list);
    for (const r of measured)
      expect(r.titleWidth, r.title).toBeGreaterThanOrEqual(200);
    expect(overlaps(measured)).toEqual([]);
  });

  test(`rows with empty columns, ${width}px: axe is clean`, async () => {
    await open(width, EMPTY_ROWS);
    expect(await clean()).toEqual([]);
  });

  // A pill with every count is far wider than the slot. Rows that fill the same
  // columns still start theirs at the same place, so one such pill widens the
  // CI track for all of them.
  test(`rows with the same filled columns line up beside a long CI pill at ${width}px`, async () => {
    const rows = measure(await open(width, LONG_PILL_ROWS));
    expect(misaligned(rows)).toEqual([]);
    expect(rows.map((r) => r.group)).toEqual(
      [
        'flags false, action false',
        'flags false, action true',
        'flags true, action false',
      ].flatMap((group) => [group, group]),
    );
    expect(overlaps(rows)).toEqual([]);
    for (const r of rows)
      expect(r.titleWidth, r.title).toBeGreaterThanOrEqual(200);
  });
}

// The repository column takes what its longest name needs and no more.
const rooms = (list: HTMLElement) =>
  [...list.querySelectorAll<HTMLElement>('.row')].map((r) => {
    const repo = (
      r.querySelector('.repo') as HTMLElement
    ).getBoundingClientRect();
    const name = r.querySelector('.repo-name') as HTMLElement;
    return {
      width: repo.width,
      spare: repo.right - name.getBoundingClientRect().right,
      cut: name.scrollWidth > name.clientWidth,
      title: r.querySelector('.title-cell')?.getBoundingClientRect().width ?? 0,
    };
  });

test('a short repository name keeps the narrow column and the title takes the rest', async () => {
  const [full, bare] = rooms(
    await open(1280, [
      pr(54, 'Full', { comments: true, repo: 'demo/web' }),
      pr(52, 'Bare', { actions: 'none', repo: 'demo/web' }),
    ]),
  );
  expect(Math.abs(bare.width - full.width)).toBeLessThanOrEqual(1);
  // All it gets back from the two empty columns.
  expect(bare.title).toBeGreaterThan(full.title + 250);
});

test('the repository column grows to the longest name and stops there', async () => {
  const [short, longest] = rooms(
    await open(1280, [
      pr(52, 'Bare', { actions: 'none' }),
      pr(53, 'Bare, long repository name', {
        actions: 'none',
        repo: 'example-organisation/payments-gateway',
      }),
    ]),
  );
  expect([short.cut, longest.cut]).toEqual([false, false]);
  expect(short.width).toBeCloseTo(longest.width, 0);
  expect(longest.spare).toBeLessThanOrEqual(3);
});
