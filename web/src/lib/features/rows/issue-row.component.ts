import { flushSync, unmount } from 'svelte';
import { afterEach, expect, test, vi } from 'vitest';
import { page } from 'vitest/browser';
import { domSafeId } from '#lib/data/pull-key.js';
import {
  type LinkedPullRequest,
  linkedPillId,
  linkedRow,
} from '#lib/linked-pull-requests.js';
import { openMilestone } from '#lib/milestone-dialog.js';
import { setTimezoneSetting } from '#lib/time.svelte.js';
import { createTitleHover } from '#lib/ui/title-hover.js';
import { createRowCells, type IssuePart } from './index.js';

vi.mock('svelte', async (original) => {
  const real = await original<typeof import('svelte')>();
  return { ...real, unmount: vi.fn(real.unmount) };
});

vi.mock('#lib/milestone-dialog.js', () => ({ openMilestone: vi.fn() }));

// An issue row is drawn whole, element included, at the end of a list.

const cells = createRowCells({
  ago: (iso) => `at ${iso.slice(8, 10)}`,
  titleHover: createTitleHover(),
  prefetch: { enter: () => {}, leave: () => {} },
});

const item = {
  forge: 'github',
  repo: 'demo-owner/demo-repo',
  number: 12,
  title: 'Search forgets the filter',
  labels: [{ name: 'Bug', color: 'd73a4a' }],
  author: 'demo-user',
  authorUrl: 'https://example.com/demo-user',
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-02T00:00:00Z',
};

const pull = (number: number, draft = false): LinkedPullRequest => ({
  forge: 'github',
  repo: item.repo,
  number,
  draft,
  ci: 'success',
  checks: { passed: 2, running: 0, waiting: 0, failed: 0 },
  awaitingWorkflowApproval: false,
  checksIncomplete: false,
  pageUrl: `/pull-requests.html?pr=${number}`,
});

type Props = Extract<IssuePart<LinkedPullRequest>, { kind: 'row' }>['row'];

const drawRow = (list: HTMLElement, row: Props) =>
  cells.issueList<LinkedPullRequest>(list).draw([{ kind: 'row', row }]);

const milestoneOpens = { onOpenIssue: vi.fn(), onOpenLinked: vi.fn() };

function draw(over: Partial<Props> = {}) {
  const list = document.createElement('div');
  document.body.appendChild(list);
  const opened: string[] = [];
  const linked: [number, string][] = [];
  drawRow(list, {
    rowKey: 'github/demo-owner/demo-repo#12',
    item,
    logoUrl: undefined,
    triggerId: 'details-trigger-x',
    detailsRef: {
      forge: item.forge,
      repo: item.repo,
      subject: 'issue',
      number: item.number,
    },
    pills: [
      linkedRow('x', item.repo, [pull(20)], () => null),
      linkedRow('x:refs', item.repo, [pull(21, true)], () => null, 'refs'),
    ],
    onOpen: (id) => opened.push(id),
    onOpenLinked: (pr, id) => linked.push([pr.number, id]),
    milestoneOpens,
    ...over,
  });
  const row = list.lastElementChild as HTMLElement;
  return { row, opened, linked };
}

const shape = (el: Element) => [...el.children].map((c) => c.classList[0]);

afterEach(() => {
  cells.destroy();
  document.body.replaceChildren();
});

test('draws the whole row into its element at once, with no text between', () => {
  const { row } = draw();

  expect(shape(row)).toEqual(['repo', 'title-cell', 'row-meta', 'go']);
  expect(shape(row.querySelector('.title-cell') as Element)).toEqual([
    'title',
    'label-chip',
    'linked-prs',
  ]);
  expect(shape(row.querySelector('.row-meta') as Element)).toEqual([
    'activity',
    'empty-cell',
  ]);
  expect(row.querySelector('.go')?.textContent).toBe('→');
  const stray = [row, ...row.querySelectorAll('.title-cell, .row-meta')]
    .flatMap((el) => [...el.childNodes])
    .filter((node) => node.nodeType === Node.TEXT_NODE && node.textContent);
  expect(stray).toEqual([]);
});

test('the component makes the row element, and the key live updates find it by', () => {
  const { row } = draw();

  expect(row.className).toBe('row issue-row');
  expect(row.dataset.issueKey).toBe('github/demo-owner/demo-repo#12');
  expect(row.parentElement?.childElementCount).toBe(1);
});

test('an issue with no linked pull request draws no pill group', () => {
  const { row } = draw({
    pills: [
      linkedRow('x', item.repo, [], () => null),
      linkedRow('x:refs', item.repo, undefined, () => null, 'refs'),
    ],
  });

  expect(row.querySelector('.linked-prs')).toBeNull();
});

test('the title and a linked pill each answer a click', () => {
  const { row, opened, linked } = draw();

  row.querySelector<HTMLElement>('button.title')?.click();
  row.querySelectorAll<HTMLElement>('button.linked-pr')[1]?.click();

  expect(opened).toEqual(['details-trigger-x']);
  expect(linked).toEqual([[21, linkedPillId('x:refs', pull(21))]]);
});

const milestone = { number: 3, title: 'v2.0' };

test('an issue in a milestone draws a chip named for it, after the labels', () => {
  const { row } = draw({ item: { ...item, milestone } });
  const chip = row.querySelector<HTMLElement>('.milestone-chip');

  expect(chip?.getAttribute('aria-label')).toBe('Milestone: v2.0');
  expect(chip?.textContent?.trim()).toBe('v2.0');
  expect(chip?.parentElement?.previousElementSibling?.classList[0]).toBe(
    'label-chip',
  );
});

test("an issue's milestone counts fill the chip and show beside it", () => {
  const { row } = draw({
    item: {
      ...item,
      milestone: { ...milestone, openCount: 5, closedCount: 3 },
    },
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

test('an issue in no milestone draws no chip', () => {
  const { row } = draw({ item: { ...item, milestone: null } });

  expect(row.querySelector('.milestone-chip')).toBeNull();
});

test('a list grouped by milestone leaves the chip off', () => {
  const { row } = draw({
    item: { ...item, milestone },
    fields: {
      forge: true,
      repo: true,
      logo: true,
      author: true,
      milestone: false,
    },
  });

  expect(row.querySelector('.milestone-chip')).toBeNull();
});

test('the chip opens the milestone dialog, not the issue, and says it is a dialog', () => {
  const { row, opened } = draw({ item: { ...item, milestone } });
  const chip = row.querySelector<HTMLElement>('.milestone-chip') as HTMLElement;

  expect(chip.getAttribute('aria-haspopup')).toBe('dialog');
  expect(chip.getAttribute('aria-expanded')).toBeNull();
  expect(chip.id).toBe(
    `milestone-chip-${domSafeId(row.dataset.issueKey ?? '')}`,
  );
  chip.click();

  expect(openMilestone).toHaveBeenCalledWith({
    title: 'v2.0',
    targets: [{ forge: item.forge, repo: item.repo, number: 3 }],
    opener: chip,
    openerId: chip.id,
    onOpenIssue: milestoneOpens.onOpenIssue,
    onOpenLinked: milestoneOpens.onOpenLinked,
  });
  expect(opened).toEqual([]);
});

test("the row's last cell takes no part in what is seen", () => {
  const { row } = draw();
  const cell = row.querySelector('.empty-cell') as Element;

  expect(getComputedStyle(cell).visibility).toBe('hidden');
});

test('destroy lets go of the list', () => {
  vi.mocked(unmount).mockClear();
  const { row } = draw();

  cells.destroy();

  expect(unmount).toHaveBeenCalledTimes(1);
  expect(row.isConnected).toBe(false);
});

// A closed issue in a milestone's list (the milestone dialog).
const closedBy = {
  href: 'https://example.com/pull/30',
  newTab: true,
  className: 'linked-pr',
  name: 'Closed by pull request #30, merged',
  tipped: false,
  word: 'Closed by',
  text: '#30 ',
  merged: 'Merged',
};

test('a closed row is struck through, has one state sign (the icon) and names the pull request that closed it', () => {
  const { row } = draw({
    closed: true,
    state: 'closed',
    closedBy,
    item: { ...item, closedAt: '2026-01-03T00:00:00Z' },
    pills: [],
  } as Partial<Props>);
  expect(row.classList.contains('is-closed')).toBe(true);
  expect(row.querySelector('.state-tag')).toBeNull();
  expect(row.querySelectorAll('.state-icon')).toHaveLength(1);
  const pill = row.querySelector('a.linked-pr') as HTMLAnchorElement;
  expect(pill.getAttribute('aria-label')).toBe(
    'Closed by pull request #30, merged',
  );
  expect(pill.querySelector('.ci-pill')).toBeNull();
  expect(row.querySelector('.activity-when')?.textContent).toContain('closed');
  expect(row.querySelector('.activity-when')?.textContent).toContain('at 03');
});

test('an open row has no Closed tag', () => {
  const { row } = draw();
  expect(row.classList.contains('is-closed')).toBe(false);
  expect(row.querySelector('.state-tag')).toBeNull();
});

test('a list can name the attribute the row is found by', () => {
  const { row } = draw({
    keyAttr: 'data-milestone-issue-key',
  } as Partial<Props>);
  expect(row.getAttribute('data-milestone-issue-key')).toMatch(
    /\/demo-owner\/demo-repo#12$/,
  );
  expect(row.hasAttribute('data-issue-key')).toBe(false);
});

test('a closed row strikes and dims its title, not the number (#7176)', () => {
  const { row } = draw({ closed: true, pills: [] } as Partial<Props>);
  const open = draw().row;
  const styleOf = (at: Element, selector: string) =>
    getComputedStyle(at.querySelector(selector) as Element);
  const title = styleOf(row, '.title-text');
  expect(title.textDecorationLine).toBe('line-through');
  expect(title.color).not.toBe(styleOf(open, '.title-text').color);
  expect(styleOf(row, '.title-text .num').display).toBe('inline-block');
  expect(styleOf(row, '.author').color).toBe(title.color);
  expect(styleOf(row, '.repo-name').color).toBe(title.color);
  expect(styleOf(open, '.title-text').textDecorationLine).toBe('none');
});

test('an issue with a due date draws it after the labels', () => {
  const { row } = draw({ item: { ...item, dueOn: '2999-12-24' } });
  const chip = row.querySelector<HTMLElement>('.attr-chip.due');

  expect(chip?.textContent?.trim()).toBe('Due 24 Dec 2999');
  expect(chip?.classList.contains('overdue')).toBe(false);
  expect(chip?.previousElementSibling?.classList[0]).toBe('label-chip');
});

test('a passed due date says so in words, bold and outlined', () => {
  const { row } = draw({ item: { ...item, dueOn: '2000-12-18' } });
  const chip = row.querySelector<HTMLElement>('.attr-chip.due.overdue');

  expect(chip?.textContent?.trim()).toBe('Overdue since 18 Dec 2000');
  const usual = draw({ item: { ...item, dueOn: '2999-12-24' } }).row;
  const style = getComputedStyle(chip as HTMLElement);
  const plain = getComputedStyle(
    usual.querySelector('.attr-chip.due') as Element,
  );
  expect(style.fontWeight).toBe('700');
  expect(plain.fontWeight).not.toBe('700');
  expect(style.color).not.toBe(plain.color);
  expect(style.borderTopColor).not.toBe(plain.borderTopColor);
  expect(style.backgroundColor).not.toBe(plain.backgroundColor);
});

test('a row left open past midnight turns overdue with no new data', async () => {
  vi.useFakeTimers();
  vi.setSystemTime(Date.parse('2026-12-20T23:59:30Z'));
  setTimezoneSetting('UTC');
  try {
    const { row } = draw({ item: { ...item, dueOn: '2026-12-20' } });
    const chip = () => row.querySelector('.attr-chip.due')?.textContent?.trim();
    flushSync();
    expect(chip()).toBe('Due 20 Dec');

    await vi.advanceTimersByTimeAsync(60_000);
    flushSync();

    expect(chip()).toBe('Overdue since 20 Dec');
  } finally {
    setTimezoneSetting('');
    vi.useRealTimers();
  }
});

test('an issue with no due date draws no chip', () => {
  const { row } = draw();

  expect(row.querySelector('.attr-chip.due')).toBeNull();
});

test('a closed issue draws no due date', () => {
  const { row } = draw({
    item: { ...item, dueOn: '2000-12-18' },
    closed: true,
  });

  expect(row.querySelector('.attr-chip.due')).toBeNull();
});

test('an issue with sub-issues says how many are done, after the labels', () => {
  const { row } = draw({ item: { ...item, subIssues: { done: 3, total: 7 } } });
  const chip = row.querySelector<HTMLElement>('.attr-chip.sub-issues');

  expect(chip?.textContent?.trim()).toBe('3 of 7 done');
  expect(chip?.previousElementSibling?.classList[0]).toBe('label-chip');
});

test('the sub-issue bar is filled by the share done and hidden from readers', () => {
  const { row } = draw({ item: { ...item, subIssues: { done: 1, total: 4 } } });
  const bar = row.querySelector<HTMLElement>('.attr-chip.sub-issues .bar');
  const fill = bar?.firstElementChild as HTMLElement;

  expect(bar?.getAttribute('aria-hidden')).toBe('true');
  expect(
    fill.getBoundingClientRect().width / (bar as HTMLElement).clientWidth,
  ).toBeCloseTo(0.25, 1);
});

test('the progress chip opens the dialog at the sub-issues, when asked to', () => {
  const sections: [string, string][] = [];
  const { row } = draw({
    item: { ...item, subIssues: { done: 3, total: 7 } },
    onOpenSection: (section, id) => sections.push([section, id]),
  });
  const chip = row.querySelector<HTMLButtonElement>(
    'button.attr-chip.sub-issues',
  );

  expect(chip?.textContent?.trim()).toBe('3 of 7 done');
  expect(chip?.getAttribute('aria-haspopup')).toBe('dialog');
  chip?.click();
  expect(sections).toEqual([['sub-issues', chip?.id]]);
  expect(chip?.id).toMatch(/^sub-issues-chip-/);
});

test('the blocked chip opens the dialog at the blockers, when asked to', () => {
  const sections: [string, string][] = [];
  const { row, opened } = draw({
    item: {
      ...item,
      blockedBy: { open: 1, blockers: [{ repo: item.repo, number: 46 }] },
    },
    onOpenSection: (section, id) => sections.push([section, id]),
  });
  const chip = row.querySelector<HTMLButtonElement>(
    'button.attr-chip.blocked-by',
  );

  expect(chip?.textContent?.trim()).toBe('Blocked by #46');
  chip?.click();
  expect(sections).toEqual([['blocked-by', chip?.id]]);
  expect(opened).toEqual([]);
});

test('the chips stay plain text where nothing opens a section', () => {
  const { row } = draw({
    item: {
      ...item,
      subIssues: { done: 1, total: 2 },
      blockedBy: { open: 1, blockers: [{ repo: item.repo, number: 46 }] },
    },
  });

  expect(row.querySelector('button.attr-chip')).toBeNull();
});

test('an issue with no sub-issues draws no progress chip', () => {
  const { row } = draw();

  expect(row.querySelector('.attr-chip.sub-issues')).toBeNull();
});

test("someone else's issue is marked, after the labels", () => {
  const { row } = draw({ item: { ...item, authorIsMe: false } });
  const chip = row.querySelector<HTMLElement>('.attr-chip.outside');

  expect(chip?.textContent?.trim()).toBe('Outside contributor');
  expect(chip?.previousElementSibling?.classList[0]).toBe('label-chip');
});

test('my own issue carries no mark', () => {
  const { row } = draw({ item: { ...item, authorIsMe: true } });

  expect(row.querySelector('.attr-chip.outside')).toBeNull();
});

test('an issue with an open blocker names it, after the sub-issue chip', () => {
  const { row } = draw({
    item: {
      ...item,
      subIssues: { done: 1, total: 2 },
      blockedBy: { open: 1, blockers: [{ repo: item.repo, number: 46 }] },
    },
  });
  const chip = row.querySelector<HTMLElement>('.attr-chip.blocked-by');

  expect(chip?.textContent?.trim()).toBe('Blocked by #46');
  expect(chip?.previousElementSibling?.classList.contains('sub-issues')).toBe(
    true,
  );
});

test('a blocker in another repository is named in full, the rest counted', () => {
  const { row } = draw({
    item: {
      ...item,
      blockedBy: {
        open: 3,
        blockers: [{ repo: 'demo-owner/other', number: 9 }],
      },
    },
  });

  expect(row.querySelector('.attr-chip.blocked-by')?.textContent?.trim()).toBe(
    'Blocked by demo-owner/other#9 and 2 more',
  );
});

test('an issue nothing blocks draws no blocked chip', () => {
  const { row } = draw();

  expect(row.querySelector('.attr-chip.blocked-by')).toBeNull();
});

test('a long cross-repository blocker wraps inside the row on a phone', async () => {
  await page.viewport(390, 844);
  const { row } = draw({
    item: {
      ...item,
      blockedBy: {
        open: 3,
        blockers: [
          { repo: 'demo-owner/a-very-long-repository-name', number: 9 },
        ],
      },
    },
  });
  const chip = row.querySelector<HTMLElement>('.attr-chip.blocked-by');
  const box = chip?.getBoundingClientRect();

  expect(chip?.textContent?.trim()).toBe(
    'Blocked by demo-owner/a-very-long-repository-name#9 and 2 more',
  );
  expect(chip?.scrollWidth).toBeLessThanOrEqual(chip?.clientWidth ?? 0);
  expect(box?.right).toBeLessThanOrEqual(390);
});

const daysAgo = (days: number) =>
  new Date(Date.now() - days * 24 * 3600_000 - 60_000).toISOString();

test("an outside contributor's issue nobody answered says how long it has waited", () => {
  const { row } = draw({
    item: {
      ...item,
      authorIsMe: false,
      commentCount: 0,
      createdAt: daysAgo(3),
    },
  });

  expect(
    row
      .querySelector('.attr-chip.outside')
      ?.textContent?.replace(/\s+/g, ' ')
      .trim(),
  ).toBe('Outside contributor · no reply for 3 days');
});

test('one day is said in the singular', () => {
  const { row } = draw({
    item: {
      ...item,
      authorIsMe: false,
      commentCount: 0,
      createdAt: daysAgo(1),
    },
  });

  expect(row.querySelector('.attr-chip.outside')?.textContent).toContain(
    'no reply for 1 day',
  );
  expect(row.querySelector('.attr-chip.outside')?.textContent).not.toContain(
    '1 days',
  );
});

test('an issue I replied to last says nothing of waiting', () => {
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

  expect(row.querySelector('.attr-chip.outside')?.textContent?.trim()).toBe(
    'Outside contributor',
  );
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
  const box = chip?.getBoundingClientRect();

  expect(chip?.textContent?.replace(/\s+/g, ' ').trim()).toBe(
    'Outside contributor · no reply for 12 days',
  );
  expect(chip?.scrollWidth).toBeLessThanOrEqual(chip?.clientWidth ?? 0);
  expect(box?.right).toBeLessThanOrEqual(390);
});

test('a shipped issue draws a pill to its release, and an unreleased one none', () => {
  const release = (tag: string) => ({
    tag,
    name: '',
    url: `https://example.com/demo-owner/demo-repo/releases/tag/${tag}`,
    publishedAt: '2026-01-03T00:00:00Z',
    prerelease: false,
  });
  const shipped = draw({
    item: { ...item, shippedIn: [release('v1.4.0'), release('v1.3.2')] },
  }).row;
  const pill = shipped.querySelector('.title-cell a.shipped-pill');
  expect(pill?.textContent).toContain('Shipped in v1.4.0');
  expect(pill?.getAttribute('href')).toBe(release('v1.4.0').url);
  expect(pill?.getAttribute('aria-haspopup')).toBe('dialog');

  const unreleased = draw({ item: { ...item, shippedIn: [] } }).row;
  expect(unreleased.querySelector('.shipped-pills')).toBeNull();
});
