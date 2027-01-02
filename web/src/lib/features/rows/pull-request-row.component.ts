import axe from 'axe-core';
import { mount, tick, unmount } from 'svelte';
import { SvelteMap } from 'svelte/reactivity';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { page } from 'vitest/browser';
import { type ClosingIssue, closingRow } from '#lib/closing-issues.js';
import CiPill from '#lib/ui/CiPill.svelte';
import { ciPillModel } from '#lib/ui/ci-pill-model.js';
import { createTitleHover } from '#lib/ui/title-hover.js';
import { railColour, tokenColour } from '../../../rail-colour';
import { teachShippedForges } from '../../data/forges-fixture';
import { createRowCells, type DrawnRow, type PullPart } from './index.js';

vi.mock('svelte', async (original) => {
  const real = await original<typeof import('svelte')>();
  return { ...real, unmount: vi.fn(real.unmount) };
});

// A pull request row is drawn whole, its element included, with what the board
// builds by hand put in as it is drawn. Some of its nodes then move between its
// cells with the width of the list.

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
  state: 'unknown',
});

const failed = () =>
  ciPillModel({
    cls: 'failure',
    glyph: 'failure',
    word: 'Failed',
    counts: { passed: 8, running: 0, waiting: 0, failed: 3 },
  });

type One = Extract<PullPart<ClosingIssue>, { kind: 'row' }>;
type Props = One['row'];
type Built = One['built'];
type Layout = Parameters<
  ReturnType<typeof cells.pullList<ClosingIssue>>['draw']
>[1];

const wide = { oneLine: false, phone: false };
const oneLine = { oneLine: true, phone: false };
const phone = { oneLine: false, phone: true };

/** A node the board builds by hand, told apart by its class. */
const node = (name: string) => {
  const el = document.createElement('div');
  el.className = name;
  return el;
};

const status = {
  id: 'status-area-x',
  message: 'Behind the base branch.',
  next: 'Update the branch.',
  fix: false,
  earlier: null,
};

function draw(
  over: Partial<Props> = {},
  built: Partial<Built> = {},
  layout: Layout = wide,
) {
  const opened: string[] = [];
  const linked: [number, string][] = [];
  const pipelines: Element[] = [];
  const comments: string[] = [];
  const handed: DrawnRow[] = [];
  const said: Props = {
    rowKey: 'github/demo-owner/demo-repo#7',
    item,
    logoUrl: undefined,
    triggerId: 'details-trigger-x',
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
    closeLock: null,
    queue: null,
    mergeAction: null,
    close: null,
    renovate: null,
    renovateFix: null,
    dependabot: null,
    dependabotFix: null,
    autoMerge: null,
    update: null,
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
    onOpenLinked: (issue, id) => linked.push([issue.number, id]),
    chips: [{ name: 'draft', label: 'Draft' }],
    status: null,
    ...over,
  };
  cells.pullList<ClosingIssue>(document.body).draw(
    [
      {
        kind: 'row',
        row: said,
        built: { wait: null, leading: [], actions: [], fix: null, ...built },
        drawn: (drawn) => handed.push(drawn),
      },
    ],
    layout,
  );
  const [slots] = handed;
  const { row } = slots;
  return { row, slots, opened, linked, pipelines, comments };
}

const shape = (el: Element) => [...el.children].map((c) => c.classList[0]);
const at = (el: Element, selector: string) =>
  el.querySelector(selector) as HTMLElement;
// An element's own classes, without the one Svelte scopes its styles by.
const classes = (el: Element | null | undefined) =>
  [...(el?.classList ?? [])].filter((c) => !c.startsWith('svelte-'));
// The nodes that move, each named by its first class, and where each one is.
const placed = (row: HTMLElement) =>
  Object.fromEntries(
    ['attr-cluster', 'status-area'].map((name) => [
      name,
      at(row, `.${name}`)?.parentElement?.classList[0] ?? null,
    ]),
  );

beforeEach(teachShippedForges);

const pill = (cls: string, over: Record<string, unknown> = {}) => ({
  model: ciPillModel({ cls, glyph: 'failure', word: 'State', ...over }),
  id: 'pipeline-trigger-x',
  onopen: () => {},
});
const mergeable = {
  status: 'mergeable',
  ci: 'success',
  conflict: {},
  earlier: '',
};
const conflicting = {
  ...mergeable,
  status: 'conflicting',
  conflict: { confirmed: true },
};
const chipIn = (label: string) => {
  const chip = node('wait-chip');
  chip.setAttribute('aria-label', `${label}, demo-owner/demo-repo#7`);
  return chip;
};

test.each<[string, string, Partial<Props>, string?]>([
  ['passed', '--good', { ci: pill('success') }],
  ['failed', '--critical', { ci: pill('failure') }],
  ['running', '--warning', { ci: pill('pending') }],
  [
    'held for approval',
    '--warning',
    { ci: pill('failure', { awaiting: true }) },
  ],
  [
    'queued',
    '--queued',
    {
      ci: pill('pending', {
        reportsQueued: true,
        counts: { passed: 0, running: 0, waiting: 2, failed: 0 },
      }),
    },
  ],
  ['without checks', '--neutral', { ci: pill('none') }],
  ['cancelled', '--neutral', { ci: pill('cancelled') }],
  [
    'passed but conflicting',
    '--critical',
    { ci: pill('success'), merge: conflicting },
  ],
  [
    'passed, waiting for the forge',
    '--neutral',
    { ci: pill('success') },
    'Waiting for the forge',
  ],
  [
    'conflicting, waiting for the forge',
    '--critical',
    { ci: pill('success'), merge: conflicting },
    'Waiting for the forge',
  ],
  [
    'passed, checking for conflicts',
    '--good',
    { ci: pill('success') },
    'Checking for conflicts',
  ],
])('a row that is %s draws its rail in %s (#6930)', (_, token, over, chip) => {
  const { row } = draw(
    { merge: mergeable, ...over },
    chip ? { wait: chipIn(chip) } : {},
  );

  expect(railColour(row)).toBe(tokenColour(token));
});

test('the rail is decoration: the pill says the state in words (#6930)', () => {
  const { row } = draw();
  const rail = at(row, ':scope > .state-rail');

  expect(rail.getAttribute('aria-hidden')).toBe('true');
  expect(rail.textContent).toBe('');
  expect(getComputedStyle(rail).borderLeftWidth).toBe('4px');
  // Out of the flow, so it takes no grid cell, height or width.
  expect(getComputedStyle(rail).position).toBe('absolute');
});

// A stack's member the filters leave out is muted, its rail with its pill.
test('a dimmed stack row greys its rail as it greys its pill (#6930)', () => {
  const { row } = draw({ ci: pill('success') });
  const muted = () =>
    ['.ci-slot', ':scope > .state-rail'].map(
      (part) => getComputedStyle(at(row, part)).filter,
    );
  expect(muted()).toEqual(['none', 'none']);

  row.classList.add('stack-dim');

  expect(muted()).toEqual(['grayscale(1)', 'grayscale(1)']);
});

afterEach(() => {
  cells.destroy();
  document.body.replaceChildren();
});

const open = { kind: 'open' as const, press: () => {} };

test('a release row says nothing standing about being behind (#5894)', () => {
  for (const over of [{}, { update: open }]) {
    const { row } = draw(over);

    expect(row.querySelector('p.release-behind-note')).toBeNull();
    cells.destroy();
    document.body.replaceChildren();
  }
});

test('a release row and a row of another list both lead with the forge mark (#5894, #7860)', () => {
  const { row } = draw({});
  expect(row.querySelector('.repo .forge-mark-cell svg')).not.toBeNull();
  expect(row.querySelector('.repo .forge-badge')).toBeNull();
  cells.destroy();
  document.body.replaceChildren();

  const other = draw({ release: false }).row;
  expect(other.querySelector('.repo .forge-mark-cell svg')).not.toBeNull();
  expect(other.querySelector('.repo .forge-badge')).toBeNull();
});

test('a conflict row carries the Resolve link to the status cell (#5886)', () => {
  const { row } = draw({ resolve: true });
  const link = row.querySelector('.row-action-bar > a.row-action-resolve');

  expect(link?.textContent).toBe('Resolve ↗');
  expect(link?.getAttribute('href')).toBe(item.url);
  cells.destroy();
  document.body.replaceChildren();
  expect(draw({}).row.querySelector('a.row-action-resolve')).toBeNull();
});

test('a stopped row carries the Open link to the status cell (#5886)', () => {
  const { row } = draw({ open: true });
  const link = row.querySelector('.row-action-bar > a.row-action-resolve');

  expect(link?.textContent).toBe('Open ↗');
  expect(link?.getAttribute('href')).toBe(item.url);
  cells.destroy();
  document.body.replaceChildren();
  expect(draw({}).row.querySelector('a.row-action-resolve')).toBeNull();
});

test('draws the whole row into its element at once, with no text between', () => {
  const { row } = draw({ update: open }, { actions: [node('built-action')] });

  expect(shape(row)).toEqual([
    'repo',
    'title-cell',
    'row-meta',
    'go',
    'state-rail',
  ]);
  expect(shape(at(row, '.title-cell'))).toEqual([
    'title',
    'label-chip',
    'linked-prs',
    'pill-tip-host',
    'release-version',
  ]);
  expect(shape(at(row, '.row-meta'))).toEqual(['activity', 'status-cell']);
  expect(shape(at(row, '.status-cell'))).toEqual([
    'state-group',
    'status-flags',
    'wait-slot',
    'row-action-bar',
  ]);
  expect(shape(at(row, '.status-flags'))).toEqual(['merge-pill']);
  expect(shape(at(row, '.state-group'))).toEqual(['ci-slot', 'attr-cluster']);
  expect(shape(at(row, '.ci-slot'))).toEqual(['ci-pill', 'ci-tally']);
  expect(at(row, '.go').textContent).toBe('→');
  const stray = [
    row,
    ...row.querySelectorAll(
      '.title-cell, .row-meta, .status-cell, .status-flags, .state-group',
    ),
  ]
    .flatMap((el) => [...el.childNodes])
    .filter((node) => node.nodeType === Node.TEXT_NODE && node.textContent);
  expect(stray).toEqual([]);
});

test('draws the row element with the key the board finds it by', () => {
  const { row } = draw();

  expect(row.parentElement).toBe(document.body);
  expect(classes(row)).toEqual(['row']);
  expect(row.dataset.prKey).toBe('github/demo-owner/demo-repo#7');
});

test('hands back the title cell and the status cell', () => {
  const { row, slots } = draw();

  expect(slots.titleCell).toBe(at(row, ':scope > .title-cell'));
  expect(slots.statusCell).toBe(at(row, '.row-meta > .status-cell'));
});

test('puts what the board built into the row as it draws it', () => {
  const [primary, update] = [node('built-action'), node('built-update')];
  const { row } = draw(
    { status: { ...status, fix: true } },
    {
      wait: node('built-wait'),
      actions: [primary, update],
      fix: node('built-fix'),
    },
  );

  expect(shape(at(row, '.wait-slot'))).toEqual(['built-wait']);
  expect([...at(row, '.row-action-bar').children]).toEqual([primary, update]);
  expect(shape(at(row, '.status-area-fix'))).toEqual(['built-fix']);
  expect(shape(at(row, '.status-cell'))).toEqual([
    'state-group',
    'status-flags',
    'status-area',
    'wait-slot',
    'row-action-bar',
  ]);
});

test('a row with nothing extra draws none of the optional parts', () => {
  const { row, slots } = draw({
    pills: [
      closingRow('x', item.repo, []),
      closingRow('x:refs', item.repo, undefined),
    ],
    release: false,
    chips: [],
    merge: { status: 'mergeable', ci: 'success', conflict: {}, earlier: '' },
    review: { item: {}, triggerId: 'none', onOpen: () => {} },
  });

  expect(shape(row)).toEqual([
    'repo',
    'title-cell',
    'row-meta',
    'go',
    'state-rail',
  ]);
  expect(shape(at(row, '.title-cell'))).toEqual(['title', 'label-chip']);
  expect(shape(slots.statusCell)).toEqual(['state-group', 'wait-slot']);
  expect(at(row, '.wait-slot').matches(':empty')).toBe(true);
  // The cluster is always there to be placed; empty, it is not shown.
  expect(at(row, '.attr-cluster').matches(':empty')).toBe(true);
});

test('draws the attribute chips into the cluster', () => {
  const { row } = draw({
    chips: [
      { name: 'draft', label: 'Draft' },
      { name: 'bot', label: 'Bot' },
    ],
  });

  expect(shape(at(row, '.attr-cluster'))).toEqual(['attr-chip', 'attr-chip']);
  expect(at(row, '.attr-cluster').textContent).toBe('DraftBot');
});

test('draws the status block with its words, and no marks it was not given', () => {
  const { row } = draw({ status });
  const area = at(row, '.status-area');

  expect(classes(area)).toEqual(['status-area']);
  expect(area.hasAttribute('data-claim')).toBe(false);
  expect(area.hasAttribute('title')).toBe(false);
  expect(at(area, '#status-area-x').textContent).toBe(
    'Behind the base branch.Update the branch.',
  );
  expect(area.textContent).toBe('Behind the base branch.Update the branch.');
  expect(area.querySelector('.status-area-fix')).toBeNull();
});

test('marks a status block that is an earlier answer', () => {
  const { row } = draw({
    status: {
      ...status,
      earlier: 'Earlier.',
    },
  });
  const area = at(row, '.status-area');

  expect(classes(area)).toEqual(['status-area']);
  expect(area.dataset.claim).toBe('carried_over');
  expect(area.title).toBe('Earlier.');
  expect(classes(area.lastElementChild)).toEqual(['sr-only']);
  expect(area.lastElementChild?.textContent).toBe(' Earlier.');
});

test('on a wide list the chips follow the CI pill and the block the status', () => {
  const { row } = draw({ status }, {}, wide);

  expect(placed(row)).toEqual({
    'attr-cluster': 'state-group',
    'status-area': 'status-cell',
  });
  expect(classes(at(row, '.ci-slot').nextElementSibling)).toEqual([
    'attr-cluster',
  ]);
  expect(at(row, '.wait-slot').previousElementSibling).toBe(
    at(row, '.status-area'),
  );
});

test('on the one-line row the chips and the block sit under the title', () => {
  const { row } = draw({ status }, {}, oneLine);

  expect(placed(row)).toEqual({
    'attr-cluster': 'title-cell',
    'status-area': 'title-cell',
  });
  // What moves under the title comes after the comment count (#8473).
  expect(shape(at(row, '.title-cell')).slice(-4)).toEqual([
    'pill-tip-host',
    'release-version',
    'attr-cluster',
    'status-area',
  ]);
});

test('on a phone the chips sit under the title and the block stays below', () => {
  const { row } = draw({ status }, {}, phone);

  expect(placed(row)).toEqual({
    'attr-cluster': 'title-cell',
    'status-area': 'status-cell',
  });
});

test('a resize moves the same nodes', () => {
  const { row } = draw({ status });
  const nodes = () => ['.attr-cluster', '.status-area'].map((s) => at(row, s));
  const first = nodes();

  for (const layout of [phone, oneLine, wide]) {
    cells.placeNotes(row, layout);
    expect(nodes()).toEqual(first);
  }
});

// #5879: a step draws its number in the repository cell, and a step waiting
// on an earlier one says why to a screen reader only.
test('a step of a stack numbers itself and hides the reason it waits', () => {
  const message = 'Stacked on #6. Merge that one first.';
  const { row } = draw({ step: { n: 2, of: 3 }, waitsOn: message });

  expect(at(row, '.stack-step').textContent).toBe('2Step 2 of 3');
  const reason = [...row.querySelectorAll('.title-cell .sr-only')].find(
    (el) => el.textContent === message,
  );
  expect(reason).toBeDefined();
  expect(row.querySelector('.stack-chip, .stack-info, .stack-band')).toBeNull();
});

test('a list that widens again puts the block back above the wait slot', () => {
  const { row } = draw({ status }, {}, oneLine);

  cells.placeNotes(row, wide);

  expect(placed(row)['attr-cluster']).toBe('state-group');
  expect(at(row, '.wait-slot').previousElementSibling).toBe(
    at(row, '.status-area'),
  );
});

test('placing a row this did not draw does nothing', () => {
  const row = node('row');

  cells.placeNotes(row, phone);

  expect(row.childNodes).toHaveLength(0);
});

// #8473: the comment count sits with the chips under the title.
test('the comment count comes after the shipped pill, in the title cell', () => {
  const { row, slots } = draw({
    item: {
      ...item,
      shippedIn: [
        {
          tag: 'v1.2.0',
          name: 'v1.2.0',
          url: item.url,
          publishedAt: '2026-01-03T00:00:00Z',
          prerelease: false,
        },
      ],
    },
    release: false,
  });
  const shipped = shape(slots.titleCell);

  expect(shipped.slice(-2)).toEqual(['shipped-pills', 'pill-tip-host']);
  expect(slots.statusCell.querySelector('.review-pill')).toBeNull();
  expect(row.querySelectorAll('.review-pill')).toHaveLength(1);
});

test('a row without a comment has no count', () => {
  const { row } = draw({
    review: { item: {}, triggerId: 'none', onOpen: () => {} },
  });

  expect(row.querySelector('.review-pill, .pill-tip-host .dot')).toBeNull();
});

test('the comment count is a 24px chip on a wide row', async () => {
  await page.viewport(1280, 800);
  const { row } = draw({
    review: {
      item: { reviewComments: 2, unresolvedThreads: 2 },
      triggerId: 'review-pill-x',
      onOpen: () => {},
    },
  });
  const pill = at(row, '.title-cell .review-pill');

  expect(pill.getBoundingClientRect().height).toBe(24);
  expect(getComputedStyle(pill).fontSize).toBe('12px');
});

test('on a phone the 24px count keeps a 44px target', async () => {
  await page.viewport(390, 844);
  const { row } = draw({}, {}, phone);
  const pill = at(row, '.title-cell .review-pill');
  pill.scrollIntoView({ block: 'center' });
  const box = pill.getBoundingClientRect();
  const x = box.x + box.width / 2;
  const centre = box.y + box.height / 2;

  expect(box.height).toBe(24);
  for (const dy of [-21.5, 21.5]) {
    expect(document.elementFromPoint(x, centre + dy)?.closest('button')).toBe(
      pill,
    );
  }
});

test('the title, a closing pill and the comment pill answer a click', () => {
  const { row, opened, linked, comments } = draw();

  at(row, 'button.title').click();
  row.querySelectorAll<HTMLElement>('button.linked-pr')[1]?.click();
  at(row, 'button.review-pill').click();

  expect(opened).toEqual(['details-trigger-x']);
  expect(linked.map(([number]) => number)).toEqual([21]);
  expect(comments).toEqual(['review-pill-x']);
});

test('a closed issue pill is struck through beside a closed word, an unknown one is plain', () => {
  const { row } = draw({
    pills: [
      closingRow('x', item.repo, [
        { ...closing(20), state: 'closed' },
        { ...closing(21), state: 'unknown' },
      ]),
      closingRow('x:refs', item.repo, []),
    ],
  });
  const [closed, unknown] =
    row.querySelectorAll<HTMLElement>('button.linked-pr');

  expect(closed.getAttribute('aria-label')).toBe(
    'Closes #20, closed, opens the issue',
  );
  expect(at(closed, '.linked-pr-closed').textContent).toBe('closed');
  expect(
    getComputedStyle(at(closed, '.linked-pr-struck')).textDecorationLine,
  ).toBe('line-through');
  expect(
    getComputedStyle(at(closed, '.linked-pr-closed')).textDecorationLine,
  ).toBe('none');
  expect(unknown.querySelector('.linked-pr-struck')).toBeNull();
  expect(unknown.querySelector('.linked-pr-closed')).toBeNull();
  expect(unknown.getAttribute('aria-label')).toBe(
    'Closes #21, opens the issue',
  );
});

// Moved from tests/closed-issue-pill.spec.ts (#5931).
test.each(['light', 'dark'])(
  'a row with a closed, an open and an unknown issue pill reads and passes axe, %s',
  async (theme) => {
    document.documentElement.setAttribute('data-theme', theme);
    const { row } = draw({
      pills: [
        closingRow('x', item.repo, [
          { ...closing(20), state: 'closed' },
          { ...closing(21), state: 'open' },
        ]),
        closingRow('y', item.repo, [{ ...closing(22), state: 'unknown' }]),
      ],
    });
    const [closed, ...others] =
      row.querySelectorAll<HTMLElement>('button.linked-pr');

    expect(closed.textContent).toContain('#20');
    expect(others.map((pill) => pill.textContent?.trim())).toEqual([
      '#21',
      '#22',
    ]);
    expect(others.map((pill) => pill.getAttribute('aria-label'))).toEqual([
      'Closes #21, opens the issue',
      'Closes #22, opens the issue',
    ]);
    for (const pill of others) {
      expect(pill.querySelector('.linked-pr-struck')).toBeNull();
      expect(pill.querySelector('.linked-pr-closed')).toBeNull();
    }
    const { violations } = await axe.run(row, {
      runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'],
    });
    expect(violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
    document.documentElement.removeAttribute('data-theme');
  },
);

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
  const { row, slots } = draw({}, { actions: [node('built-action')] });
  const style = (el: Element | null) => getComputedStyle(el as Element);

  expect(style(slots.statusCell).display).toBe('flex');
  // Beside the status the bar has no box of its own.
  expect(style(at(row, '.row-action-bar')).display).toBe('contents');
  expect(style(at(row, '.attr-cluster')).display).toBe('flex');
});

test('destroy lets go of both lists', () => {
  draw({ status }, {}, phone);
  const issues = document.createElement('div');
  document.body.appendChild(issues);
  cells.issueList(issues).draw([
    {
      kind: 'row',
      row: {
        rowKey: 'github/demo-owner/demo-repo#1',
        item,
        logoUrl: undefined,
        triggerId: 'details-trigger-y',
        detailsRef: {
          forge: item.forge,
          repo: item.repo,
          subject: 'issue',
          number: item.number,
        },
        pills: [],
        onOpen: () => {},
        onOpenLinked: () => {},
      },
    },
  ]);
  vi.mocked(unmount).mockClear();

  cells.destroy();

  expect(unmount).toHaveBeenCalledTimes(2);
  expect(document.querySelector('.row')).toBeNull();
});

// #7198: the chip an Issues row has, on a pull request in a milestone.
test('a pull request in a milestone names it, one in none draws nothing', () => {
  const opens = { onOpenIssue: vi.fn(), onOpenLinked: vi.fn() };
  const chip = '.title-cell [id^="milestone-chip-"]';

  const without = draw({ milestoneOpens: opens });
  expect(without.row.querySelector(chip)).toBeNull();
  cells.destroy();

  const { row } = draw({
    item: { ...item, milestone: { number: 3, title: 'v2.0' } },
    milestoneOpens: opens,
  });
  expect(row.querySelector(chip)?.textContent).toContain('v2.0');
});

// #7360: the chip's progress fill, once the pull request's milestone carries
// the counts. The chip's own axe runs in both themes (MilestoneChip.component).
test("a pull request's milestone counts fill the chip and show beside it", () => {
  const { row } = draw({
    item: {
      ...item,
      milestone: { number: 3, title: 'v2.0', openCount: 5, closedCount: 3 },
    },
    milestoneOpens: { onOpenIssue: vi.fn(), onOpenLinked: vi.fn() },
  });
  const chip = row.querySelector<HTMLElement>('.milestone-chip');

  expect(chip?.getAttribute('aria-label')).toBe(
    'Milestone: v2.0, 3 of 8 issues closed',
  );
  expect(chip?.style.getPropertyValue('--fill')).toBe('37.5%');
  expect(row.querySelector('.milestone-count')?.textContent?.trim()).toBe(
    '3/8',
  );
});

test('a pull request milestone without counts draws no fill, not an empty one', () => {
  const { row } = draw({
    item: { ...item, milestone: { number: 3, title: 'v2.0' } },
    milestoneOpens: { onOpenIssue: vi.fn(), onOpenLinked: vi.fn() },
  });
  const chip = row.querySelector<HTMLElement>('.milestone-chip');

  expect(chip?.getAttribute('aria-label')).toBe('Milestone: v2.0');
  expect(chip?.style.getPropertyValue('--fill')).toBe('');
  expect(row.querySelector('.milestone-count')).toBeNull();
});

// #7578: the Blocked chip beside "Approve on GitHub" kept its right edge at
// 368px on every phone width, past the reason block's edge and off the screen.
// The page's scrollWidth never shows it, so the edges are compared.
test.each([320, 360, 375, 390, 412])(
  'the Blocked chip of a row waiting for approval stays in its reason block at %ipx (#7578)',
  async (width) => {
    await page.viewport(width, 900);
    const { row } = draw(
      {
        item: { ...item, runAwaitingApproval: 'waiting' },
        ci: {
          model: ciPillModel({
            cls: 'none',
            glyph: 'none',
            word: 'No checks',
            awaiting: true,
          }),
          id: 'pipeline-trigger-x',
          onopen: () => {},
        },
        merge: { status: 'blocked', ci: 'none', conflict: {}, earlier: '' },
        chips: [],
        status: {
          ...status,
          message: 'Workflow runs are waiting for approval',
          next: '',
        },
      },
      {},
      phone,
    );
    const chip = at(row, '.status-flags .merge-pill');
    expect(chip.textContent).toContain('Blocked');
    expect(chip.getBoundingClientRect().right).toBeLessThanOrEqual(
      at(row, '.status-area').getBoundingClientRect().right,
    );
  },
);

test("someone else's pull request is marked in the title cell", () => {
  const { row } = draw({
    item: { ...item, authorIsMe: false, firstContribution: true },
  });

  expect(
    row.querySelector('.title-cell .attr-chip.outside')?.textContent?.trim(),
  ).toBe('First-time contributor');
});

const daysAgo = (days: number) =>
  new Date(Date.now() - days * 24 * 3600_000 - 60_000).toISOString();

const mark = (row: HTMLElement) =>
  row
    .querySelector('.title-cell .attr-chip.outside')
    ?.textContent?.replace(/\s+/g, ' ')
    .trim();

test("an outside contributor's pull request nobody answered says how long it has waited", () => {
  const { row } = draw({
    item: {
      ...item,
      authorIsMe: false,
      commentCount: 0,
      createdAt: daysAgo(2),
    },
  });

  expect(mark(row)).toBe('Outside contributor · no reply for 2 days');
});

test('the wait counts from their newest comment when I did not write it', () => {
  const { row } = draw({
    item: {
      ...item,
      authorIsMe: false,
      firstContribution: true,
      commentCount: 3,
      createdAt: daysAgo(30),
      lastCommentAt: daysAgo(4),
      lastCommentIsMe: false,
    },
  });

  expect(mark(row)).toBe('First-time contributor · no reply for 4 days');
});

test('a pull request I replied to last says nothing of waiting', () => {
  const { row } = draw({
    item: {
      ...item,
      authorIsMe: false,
      commentCount: 4,
      createdAt: daysAgo(30),
      lastCommentAt: daysAgo(5),
      lastCommentIsMe: true,
    },
  });

  expect(mark(row)).toBe('Outside contributor');
});

test('a forge that does not report comments says nothing of waiting', () => {
  const { row } = draw({
    item: { ...item, authorIsMe: false, createdAt: daysAgo(30) },
  });

  expect(mark(row)).toBe('Outside contributor');
});

test('the wait wraps inside the row on a phone', async () => {
  await page.viewport(390, 844);
  const { row } = draw({
    item: {
      ...item,
      authorIsMe: false,
      commentCount: 0,
      createdAt: daysAgo(12),
    },
  });
  const chip = row.querySelector<HTMLElement>('.attr-chip.outside');

  expect(mark(row)).toBe('Outside contributor · no reply for 12 days');
  expect(chip?.scrollWidth).toBeLessThanOrEqual(chip?.clientWidth ?? 0);
  expect(chip?.getBoundingClientRect().right).toBeLessThanOrEqual(390);
});
