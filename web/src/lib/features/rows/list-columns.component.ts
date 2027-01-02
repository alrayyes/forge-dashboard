import axe from 'axe-core';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { page } from 'vitest/browser';
import { ciPillModel } from '#lib/ui/ci-pill-model.js';
import { createTitleHover } from '#lib/ui/title-hover.js';
import {
  armedRowChip,
  autoMergeChip,
  buildWaitChip,
  type Chip,
  mergeWaitChip,
} from '#lib/wait-chip.js';
import { createRowCells, type PullPart } from './index.js';
import type { RowFields } from './row-fields.js';

// The pull request list is one grid and every row a subgrid of it, so a column
// is sized once for all rows: author, dates, check pill, comment pill and
// action start at the same x whatever a row holds (#5006), and a row with an
// empty column keeps its width (#6722). The rows are drawn by the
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
// A pill with more counts than the CI slot holds.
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
  comments?: boolean | 'count';
  conflicting?: boolean;
  actions?: 'merge' | 'none' | 'close' | 'update' | 'dependabot' | 'renovate';
  wait?: 'armed' | 'offered';
  /** The row draws the Auto-update switch (#7714). */
  autoUpdate?: boolean;
  /** Merge alone in the bar: the board adds no Close beside it. */
  bare?: boolean;
  release?: boolean;
  fields?: RowFields;
}

type Offered = { offers: Partial<Props>; built: Partial<Built> };

const openMerge = (number: number) => ({
  kind: 'open' as const,
  id: `merge-${number}-merge`,
  press: () => {},
});

// A row whose Merge is waiting, with the board's chip that says so.
function waitOffers(
  number: number,
  wait: NonNullable<Spec['wait']>,
  repo: string,
  forge: string,
): Offered {
  const chip: Chip =
    wait === 'armed'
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
  return {
    offers: {
      mergeAction: { kind: 'wait', words: 'Waiting for CI' },
      autoMerge: { on: wait === 'armed', busy: false, press: () => {} },
      armed: wait === 'armed',
    },
    built: {
      wait: buildWaitChip(chip, {
        source: 'auto-merge',
        subject: `${repo}#${number}`,
        tipId: `wait-chip-tip-${number}`,
      }),
      actions: [button('Close')],
    },
  };
}

const dependabotOffer = (number: number): Props['dependabot'] => ({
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
});

// What each kind of row offers besides a waiting Merge. Every one but `close`
// and `none` has a Merge, and the board's Close beside it.
const EXTRAS: Record<
  NonNullable<Spec['actions']>,
  (number: number) => Partial<Props>
> = {
  none: () => ({}),
  close: (number) => ({
    close: { kind: 'open', id: `close-${number}`, press: () => {} },
  }),
  merge: () => ({}),
  update: () => ({ update: { kind: 'open', press: () => {} } }),
  dependabot: (number) => ({ dependabot: dependabotOffer(number) }),
  renovate: () => ({
    renovate: { label: 'Cancel rebase', pending: true, press: () => {} },
  }),
};

function actionOffers(
  number: number,
  actions: NonNullable<Spec['actions']>,
): Offered {
  const offers = EXTRAS[actions](number);
  if (actions === 'none' || actions === 'close') {
    return { offers, built: { actions: [] } };
  }
  return {
    offers: { mergeAction: openMerge(number), ...offers },
    built: { actions: [button('Close')] },
  };
}

// A count alone makes a short pill, open threads a wide one.
function reviewItem(comments: Spec['comments']) {
  if (comments === 'count') return { reviewComments: 3, unresolvedThreads: 0 };
  return comments ? COMMENTS : { reviewComments: 0 };
}

function pr(number: number, title: string, spec: Spec = {}): One {
  const {
    ci = 'success',
    repo = REPO,
    forge = 'alpha',
    actions = 'merge',
    author = 'demo-user',
  } = spec;
  const counts = spec.counts ?? (ci === 'pending' ? RUNNING : SUCCESS);
  const bot = author.endsWith('[bot]');
  const item = {
    forge,
    repo,
    number,
    title,
    url: `https://example.com/pull/${number}`,
    labels: spec.labels ?? [],
    author,
    authorUrl: `https://example.com/${author}`,
    createdAt: new Date(Date.now() - 86_400_000).toISOString(),
    updatedAt: new Date(Date.now() - number * 1000).toISOString(),
    behind: actions === 'update' || actions === 'dependabot',
  };
  const { offers, built } = spec.wait
    ? waitOffers(number, spec.wait, repo, forge)
    : actionOffers(number, actions);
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
  if (spec.bare || spec.autoUpdate) built.actions = [];
  return {
    kind: 'row',
    row: {
      rowKey: `${forge}/${repo}#${number}`,
      item,
      logoUrl: undefined,
      triggerId: `details-trigger-${number}`,
      detailsRef: { forge, repo, subject: 'pull-request', number },
      pills: [],
      release: spec.release ?? false,
      fields: spec.fields,
      armed: false,
      closeLock: null,
      queue: null,
      mergeAction: null,
      autoMerge: null,
      autoUpdate: null,
      close: null,
      renovate: null,
      renovateFix: null,
      dependabot: null,
      dependabotFix: null,
      update: null,
      chips: bot ? [{ name: 'dependency', label: 'Dependencies' }] : [],
      status: null,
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
        item: reviewItem(spec.comments),
        triggerId: `review-pill-${number}`,
        onOpen: () => {},
      },
      onOpen: () => {},
      onOpenLinked: () => {},
      ...(spec.autoUpdate
        ? { autoUpdate: { on: false, title: 'Auto-update', press: () => {} } }
        : {}),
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
    conflicting: true,
  }),
  pr(3, 'Waiting chip', OFFERED),
  pr(4, 'Waiting chip with comments', { ...OFFERED, comments: true }),
  pr(5, 'Armed chip', { ci: 'pending', wait: 'armed' }),
  pr(6, 'Labels and comments', {
    labels: LABELS,
    comments: true,
    conflicting: true,
  }),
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
    conflicting: true,
  }),
  pr(33, 'Renovate with a long pill', {
    author: 'renovate[bot]',
    actions: 'renovate',
    ci: 'failure',
    counts: LONG_PILL,
    comments: true,
    conflicting: true,
  }),
  pr(34, 'Plain bot row', { author: 'renovate[bot]' }),
  pr(35, 'Another plain bot row', {
    author: 'dependabot[bot]',
    comments: true,
    conflicting: true,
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

// Rows with nothing in the comments column, the action column or both.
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
  await new Promise((done) => requestAnimationFrame(done));
  return el;
}

const CELLS = {
  author: '.author',
  activity: '.activity',
  'check pill': '.ci-pill',
  'merge chip': '.status-flags',
  action: '.row-action-bar',
};

interface Row {
  title: string;
  titleWidth: number;
  lefts: Record<string, number>;
  boxes: { name: string; l: number; r: number; t: number; b: number }[];
}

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
    return {
      title: (r.querySelector('.title-text')?.textContent ?? '')
        .slice(0, 30)
        .replace(/^#\d+ /, ''),
      titleWidth: r.querySelector('.title-cell')?.clientWidth ?? 0,
      lefts,
      boxes,
    };
  });
}

// Every cell starts at the same x on every row that has it, whatever the row
// leaves empty.
function misaligned(rows: Row[]): string[] {
  return Object.keys(CELLS).flatMap((name) => {
    const have = rows.filter((r) => name in r.lefts);
    return have
      .filter((r) => Math.abs(r.lefts[name] - have[0].lefts[name]) > 0.5)
      .map(
        (r) => `${r.title}: ${name} ${r.lefts[name]} ${have[0].lefts[name]}`,
      );
  });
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
    const member = (one: One) => ({
      row: one.row,
      built: one.built,
      drawn: one.drawn,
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
  test(`rows with empty columns, ${width}px: an empty column keeps its width`, async () => {
    const list = await open(width, EMPTY_ROWS);
    const rows = measure(list);
    expect(misaligned(rows)).toEqual([]);
    const by = (title: string) => named(rows, title);
    expect(by('Bare').lefts.author).toBeCloseTo(by('Full').lefts.author, 0);
    expect(by('Comments only').lefts.author).toBeCloseTo(
      by('Full').lefts.author,
      0,
    );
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
    await expect.poll(() => text.getAttribute('title')).toBe(LONG_TITLE);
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
    expect(overlaps(rows)).toEqual([]);
    for (const r of rows)
      expect(r.titleWidth, r.title).toBeGreaterThanOrEqual(200);
  });
}

// With the author left off every row, the Activity track holds only the dates,
// so it narrows and the title takes the rest (#5882). The list is drawn as the
// board draws it, with the rows' fields from the filters.
const NO_AUTHOR: RowFields = {
  forge: false,
  repo: true,
  logo: true,
  author: false,
  milestone: true,
};
const AUTHOR_ROWS = (fields?: RowFields) => [
  pr(70, 'Plain row', { fields }),
  pr(71, 'Long check pill', {
    fields,
    ci: 'failure',
    counts: LONG_PILL,
    comments: true,
  }),
  pr(72, 'No action', { fields, actions: 'none' }),
];

async function titleWidths(width: number, fields?: RowFields) {
  const list = await open(width, AUTHOR_ROWS(fields));
  const rows = measure(list);
  const out = {
    rows,
    list,
    title: rows[0].titleWidth,
    activity:
      list.querySelector<HTMLElement>('.activity')?.getBoundingClientRect()
        .width ?? 0,
  };
  return out;
}

for (const width of [1200, 1280, 1920]) {
  test(`author left off, ${width}px: the Activity track narrows and the title takes it`, async () => {
    const before = await titleWidths(width);
    cells.destroy();
    document.body.replaceChildren();
    const after = await titleWidths(width, NO_AUTHOR);
    // The author's space, less what a date with its year needs (#9044).
    expect(before.activity).toBeCloseTo(138, 0);
    expect(after.activity).toBeCloseTo(124, 0);
    expect(after.title - before.title).toBeCloseTo(14, 0);
    // The dates stay put on the right, so only the title and the Activity
    // cell changed width, and the rows still share their columns.
    expect(misaligned(after.rows)).toEqual([]);
    expect(overlaps(after.rows)).toEqual([]);
    expect(sideways(after.list).every((n) => n <= 0)).toBe(true);
  });

  test(`author left off, ${width}px: the longest date still fits its track, axe is clean`, async () => {
    const { list } = await titleWidths(width, NO_AUTHOR);
    const when = list.querySelector<HTMLElement>(
      '.activity-when',
    ) as HTMLElement;
    // The widest the board's own words give: a date from another year, in the
    // one month en-GB writes with four letters.
    const age = when.querySelector('time') as HTMLElement;
    age.textContent = '28 Sept 2023';
    expect(when.scrollWidth).toBeLessThanOrEqual(when.clientWidth);
    expect(await clean()).toEqual([]);
  });

  test(`several authors, ${width}px: the Activity track keeps its width`, async () => {
    const list = await open(width, [
      pr(80, 'Ann', { author: 'ann' }),
      pr(81, 'Bob', { author: 'bob' }),
    ]);
    expect(
      list.querySelector<HTMLElement>('.activity')?.getBoundingClientRect()
        .width,
    ).toBeCloseTo(138, 0);
  });
}

// A running row with a live Merge draws the Auto-update switch in the left
// slot, where Auto-merge sits on other running rows (#7714). Merge keeps its x
// and width, no row is taller, and nothing overflows or overlaps.
const MERGE_ROWS = [
  pr(90, 'Ready with Merge', { bare: true }),
  pr(91, 'Running with Merge', { ci: 'pending', bare: true }),
  pr(92, 'Running with Merge and Auto-update', {
    ci: 'pending',
    autoUpdate: true,
  }),
  pr(93, 'Running with Merge and a comment count', {
    ci: 'pending',
    autoUpdate: true,
    comments: 'count',
  }),
  pr(94, 'Running with Merge and a comment count, no switch', {
    ci: 'pending',
    bare: true,
    comments: 'count',
  }),
];

for (const width of [1280, 768, 390]) {
  test(`Auto-update beside Merge, ${width}px: Merge keeps its place, no row grows`, async () => {
    const list = await open(width, MERGE_ROWS);
    const rows = [...list.querySelectorAll<HTMLElement>('.row')];
    const mergeOf = (row: HTMLElement) => {
      const found = [...row.querySelectorAll('.row-action-bar button')].find(
        (b) => b.textContent?.trim() === 'Merge',
      );
      if (!found) throw new Error('the row has no Merge');
      return found.getBoundingClientRect();
    };
    const base = mergeOf(rows[0]);
    for (const row of rows.slice(1)) {
      const box = mergeOf(row);
      expect(Math.abs(box.left - base.left)).toBeLessThanOrEqual(0.5);
      expect(Math.abs(box.width - base.width)).toBeLessThanOrEqual(0.5);
    }
    // Only the rows with the offer draw the switch, left of Merge on its line.
    const switchOf = (row: HTMLElement) =>
      row.querySelector('.row-action-bar [role="switch"]');
    expect(switchOf(rows[0])).toBeNull();
    expect(switchOf(rows[1])).toBeNull();
    expect(switchOf(rows[4])).toBeNull();
    for (const row of [rows[2], rows[3]]) {
      const toggle = switchOf(row)?.getBoundingClientRect();
      expect(toggle, 'the switch is drawn').toBeDefined();
      const box = mergeOf(row);
      expect(
        toggle?.right,
        `row ${rows.indexOf(row)} at ${width}: switch ${toggle?.left}-${toggle?.right}, merge ${box.left}-${box.right}`,
      ).toBeLessThanOrEqual(box.left + 0.5);
      expect(Math.abs((toggle?.top ?? 0) - box.top)).toBeLessThan(16);
    }
    // No row is taller than the same row without the switch.
    const heights = rows.map((r) => r.getBoundingClientRect().height);
    expect(heights[2]).toBeLessThanOrEqual(
      Math.max(heights[0], heights[1]) + 1,
    );
    expect(heights[3]).toBeLessThanOrEqual(heights[4] + 1);
    expect(sideways(list).every((n) => n <= 0)).toBe(true);
    expect(await clean()).toEqual([]);
  });
}

// 1024px, between the desktop line and the phone card (#4578): with a red or
// running CI pill, the merge state is one line and covers nothing. A behind row
// draws no chip (#8472), only its Update branch button.
const BESIDE_ROWS = [
  pr(100, 'Conflict with a failed pill', {
    ci: 'failure',
    counts: LONG_PILL,
    comments: true,
    conflicting: true,
  }),
  pr(101, 'Conflict with a running pill', {
    ci: 'pending',
    comments: true,
    conflicting: true,
  }),
  pr(102, 'Behind with a failed pill', { ci: 'failure', actions: 'update' }),
  pr(103, 'Behind with a running pill', { ci: 'pending', actions: 'update' }),
];

for (const theme of ['light', 'dark'] as const) {
  test(`merge state with a red or running pill, ${theme}, 1024px: nothing overlaps or wraps`, async () => {
    document.documentElement.setAttribute('data-theme', theme);
    const list = await open(1024, BESIDE_ROWS);
    const chips = [
      ...list.querySelectorAll<HTMLElement>('.status-flags .merge-pill'),
    ];
    expect(chips.map((c) => c.textContent?.trim())).toEqual([
      'Conflict',
      'Conflict',
    ]);
    for (const chip of chips) {
      // One line of the label: a wrapped one would draw two boxes.
      const label = chip.querySelector('.merge-label') as HTMLElement;
      const range = document.createRange();
      range.selectNodeContents(label);
      expect(range.getClientRects()).toHaveLength(1);
      expect(chip.getBoundingClientRect().height).toBeLessThanOrEqual(32);
    }
    expect(overlaps(measure(list))).toEqual([]);
    expect(sideways(list).every((n) => n <= 0)).toBe(true);
    expect(await clean()).toEqual([]);
  });
}
