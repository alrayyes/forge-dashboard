import axe from 'axe-core';
import { mount, unmount } from 'svelte';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { page } from 'vitest/browser';
import { RelatedPills } from '#lib/features/details/index.js';
import { closedByPill } from '#lib/features/milestones/index.js';
import {
  type ClosingIssue,
  closingFold,
  closingRow,
} from './closing-issues.js';
import { teachShippedForges } from './data/forges-fixture';
import {
  type LinkedPullRequest,
  linkedFold,
  linkedRow,
} from './linked-pull-requests.js';
import { type MentionedIssue, mentionFold } from './mentioned-issues.js';
import ItemPill from './ui/ItemPill.svelte';
import ItemPills from './ui/ItemPills.svelte';

// Every pill that points at an issue or a pull request shows which (#9028).

beforeEach(teachShippedForges);

const REPO = 'demo-owner/demo-repo';
const FAR = 'demo-owner/a-very-long-demo-repository-name-for-a-narrow-screen';

const closes = (
  number: number,
  over: Partial<ClosingIssue> = {},
): ClosingIssue => ({
  repo: REPO,
  number,
  url: `https://example.com/issues/${number}`,
  pageUrl: `/issues.html?issue=github/${REPO}/${number}`,
  state: 'open',
  kind: 'issue',
  ...over,
});
const mention = (
  number: number,
  kind?: MentionedIssue['kind'],
): MentionedIssue => ({
  ...closes(number),
  relation: 'mentions',
  tracked: kind === 'issue',
  kind,
});
const pull = (
  number: number,
  over: Partial<LinkedPullRequest> = {},
): LinkedPullRequest => ({
  forge: 'forgejo',
  repo: REPO,
  number,
  draft: false,
  ci: 'none',
  checks: { passed: 0, running: 0, waiting: 0, failed: 0 },
  awaitingWorkflowApproval: false,
  pageUrl: `/pull-requests.html?pr=${number}`,
  url: `https://example.com/pull/${number}`,
  ...over,
});

const mounted: object[] = [];
afterEach(async () => {
  for (const app of mounted.splice(0)) await unmount(app);
  document.body.replaceChildren();
  document.documentElement.removeAttribute('data-theme');
});

const host = () => {
  const el = document.body.appendChild(document.createElement('div'));
  el.className = 'title-cell';
  return el;
};

/** The kind each pill's icon says, by the pill's accessible name. */
const kinds = (el: Element) =>
  Object.fromEntries(
    [...el.querySelectorAll('.linked-pr')].map((pill) => [
      pill.getAttribute('aria-label'),
      pill.querySelector('.kind-icon')?.getAttribute('data-kind') ?? null,
    ]),
  );

function rows(el: Element, list: unknown[]) {
  mounted.push(
    mount(ItemPills, {
      target: el,
      props: {
        rows: list as never,
        onopen: () => {},
        onmore: () => {},
      },
    }),
  );
}

const fold = (el: Element, f: unknown) =>
  mounted.push(
    mount(RelatedPills, { target: el, props: { fold: f as never } }),
  );

test('a row says an issue for Closes and a pull request for Closed by, and +N says neither', () => {
  const issues = host();
  rows(issues, [
    closingRow(
      'a',
      REPO,
      [1, 2, 3, 4].map((n) => closes(n)),
    ),
  ]);
  expect(Object.values(kinds(issues))).toEqual(['issue', 'issue', 'issue']);
  expect(issues.querySelector('.linked-pr-more .kind-icon')).toBeNull();

  const pulls = host();
  rows(pulls, [linkedRow('b', REPO, [pull(5)], () => null)]);
  expect(Object.values(kinds(pulls))).toEqual(['pullRequest']);
});

test("a row's Refs says what the board holds, and nothing when it doesn't know", () => {
  const el = host();
  rows(el, [
    closingRow('r', REPO, [
      { ...mention(21, 'issue'), relation: 'refs' },
      { ...mention(22, 'pullRequest'), relation: 'refs' },
      { ...mention(23), relation: 'refs' },
    ]),
  ]);
  expect(Object.values(kinds(el))).toEqual(['issue', 'pullRequest', null]);
});

// Forgejo reads "Fixes #2" from the description, and #2 may be a pull request.
test('a Closes pill shows the kind the server says, and none without one', () => {
  const list = [
    closes(31, { kind: 'pullRequest' }),
    closes(32, { kind: undefined }),
  ];
  const row = host();
  rows(row, [closingRow('k', REPO, list)]);
  expect(Object.values(kinds(row))).toEqual(['pullRequest', null]);

  const band = host();
  fold(band, closingFold('k', REPO, list));
  expect(Object.values(kinds(band))).toEqual(['pullRequest', null]);
});

test("the Related band's pills say their target's kind", () => {
  const el = host();
  fold(el, closingFold('c', REPO, [closes(1)]));
  fold(el, mentionFold('d', REPO, [mention(2, 'pullRequest'), mention(3)]));
  fold(
    el,
    linkedFold('e', REPO, [pull(4), pull(5, { kind: 'issue', state: 'open' })]),
  );
  mounted.push(
    mount(ItemPill, {
      target: el,
      props: { pill: closedByPill({ repo: REPO, number: 6, url: '#' }, REPO) },
    }),
  );
  expect(Object.values(kinds(el))).toEqual([
    'issue',
    'pullRequest',
    null,
    'pullRequest',
    'issue',
    'pullRequest',
  ]);
});

test('the icon is decorative and leaves the accessible name as it was', async () => {
  const el = host();
  fold(el, closingFold('c', REPO, [closes(1, { state: 'closed' })]));
  const icon = el.querySelector('.kind-icon');
  expect(icon?.getAttribute('aria-hidden')).toBe('true');
  await expect
    .element(page.getByRole('link'))
    .toHaveAccessibleName('Closes: #1, closed, opens the issue');
  // Not struck through with the number.
  expect(icon?.closest('.linked-pr-struck')).toBeNull();
});

for (const width of [390, 1280])
  for (const theme of ['light', 'dark'])
    test(`nothing clips or scrolls at ${width}px, ${theme}, and axe is clean`, async () => {
      await page.viewport(width, 800);
      document.documentElement.setAttribute('data-theme', theme);
      const el = host();
      rows(el, [
        linkedRow(
          'b',
          REPO,
          [pull(4243, { repo: FAR, draft: true })],
          () => null,
        ),
        linkedRow('b:refs', REPO, [pull(7)], () => null, 'refs'),
      ]);
      fold(el, closingFold('c', REPO, [closes(4244, { repo: FAR })]));
      fold(el, mentionFold('d', REPO, [mention(2, 'pullRequest')]));
      await document.fonts.ready;
      for (const pill of el.querySelectorAll('.linked-pr')) {
        const box = pill.getBoundingClientRect();
        expect(box.right).toBeLessThanOrEqual(width);
        const icon = pill.querySelector('.kind-icon') as Element;
        const own = icon.getBoundingClientRect();
        expect(own.width).toBe(12);
        expect(own.left).toBeGreaterThanOrEqual(box.left);
        expect(own.right).toBeLessThanOrEqual(box.right);
        // The pill's own colour, so the state colour carries to the icon.
        expect(getComputedStyle(icon).color).toBe(getComputedStyle(pill).color);
      }
      expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
      const { violations } = await axe.run(el, {
        rules: { region: { enabled: false } },
      });
      expect(violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
    });
