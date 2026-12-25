import { expect, test } from 'vitest';
import { userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import {
  type LinkedPullRequest,
  linkedFold,
  linkedRow,
  type PillCiRenderer,
} from '#lib/linked-pull-requests.js';
import { ciPillModel } from '#lib/ui/ci-pill-model.js';
import ItemPill from './ui/ItemPill.svelte';
import ItemPills from './ui/ItemPills.svelte';
import type { PillRow } from './ui/pill-model.js';

// How a linked pill is split into nodes, on a row and in the Related band
// (#4314, #4385). Both are drawn by the same component from different models.

const REPO = 'alrayyes/app';

const pr = (over: Partial<LinkedPullRequest> = {}): LinkedPullRequest => ({
  forge: 'github',
  repo: REPO,
  number: 12,
  draft: false,
  pageUrl: '/pull-requests.html?pr=github/alrayyes/app/12',
  ci: 'none',
  checks: { passed: 0, running: 0, waiting: 0, failed: 0 },
  awaitingWorkflowApproval: false,
  ...over,
});

type Tree = string | { tag: string; class: string; kids: Tree[] };

// Svelte leaves comments and empty text nodes as anchors. Neither draws.
const said = (node: Node) =>
  [...node.childNodes].filter(
    (n) => n.nodeType !== Node.COMMENT_NODE && n.textContent !== '',
  );
const tree = (n: Node): Tree =>
  n instanceof Element
    ? {
        tag: n.tagName.toLowerCase(),
        // A scoping class is the compiler's, not the pill's.
        class: [...n.classList]
          .filter((c) => !c.startsWith('svelte-'))
          .join(' '),
        kids: said(n).map(tree),
      }
    : (n.textContent ?? '');

const noCi = () => null;

async function drawRow(
  list: LinkedPullRequest[],
  renderCi: PillCiRenderer = noCi,
  relation: 'closes' | 'refs' | 'mentions' = 'closes',
  key = 'row',
) {
  const { container } = await render(ItemPills, {
    rows: [
      linkedRow(
        key,
        REPO,
        list,
        renderCi,
        relation,
      ) as unknown as PillRow<unknown>,
    ],
    onopen: () => {},
  });
  return container;
}

const rowPill = async (p: LinkedPullRequest, renderCi?: PillCiRenderer) =>
  (await drawRow([p], renderCi)).querySelector('.linked-pr') as HTMLElement;

const span = (name: string, ...kids: Tree[]) => ({
  tag: 'span',
  class: name,
  kids,
});

test('a cross-repo pill puts the repo and the number in their own nodes, the rest around them', async () => {
  const pill = await rowPill(
    pr({ repo: 'alrayyes/other', kind: 'pullRequest', state: 'merged' }),
  );

  expect(tree(pill)).toEqual({
    tag: 'button',
    class: 'linked-pr linked-ref',
    kids: [
      'PR ',
      span(
        'linked-pr-ref',
        span('linked-pr-repo', 'alrayyes/other'),
        span('linked-pr-number', '#12'),
      ),
      ' · ',
      span('linked-pr-merged', 'Merged'),
    ],
  });
  expect(pill.querySelector<HTMLElement>('.linked-pr-repo')?.title).toBe(
    'alrayyes/other',
  );
});

test('only a merged state gets the purple word', async () => {
  for (const state of ['open', 'closed'] as const)
    expect(
      (await rowPill(pr({ kind: 'pullRequest', state }))).querySelector(
        '.linked-pr-merged',
      ),
    ).toBeNull();

  expect(
    tree(await rowPill(pr({ kind: 'pullRequest', state: 'merged' }))),
  ).toMatchObject({
    kids: ['PR #12 · ', span('linked-pr-merged', 'Merged')],
  });
});

test('a same-repo pill is one plain text node', async () => {
  expect(
    tree(await rowPill(pr({ kind: 'pullRequest', state: 'open' }))),
  ).toMatchObject({ kids: ['PR #12 · Open'] });
});

test('in the band there is no relation word', async () => {
  const [pill] =
    linkedFold('k', REPO, [pr({ repo: 'alrayyes/other' })])?.pills ?? [];
  const { container } = await render(ItemPill, { pill });
  const link = container.querySelector('.linked-pr') as HTMLAnchorElement;

  expect(tree(link)).toMatchObject({
    tag: 'a',
    class: 'linked-pr',
    kids: [{ class: 'linked-pr-ref' }],
  });
  expect(link.textContent).toBe('alrayyes/other#12');
});

test('the band pill, not the row pill, carries the pipeline as a pill after a space', async () => {
  const badge = {
    model: ciPillModel({ cls: 'none', glyph: '', word: 'Running' }),
  };
  const [pill] =
    linkedFold('k', REPO, [pr()], () => ({
      badge,
      label: 'Running',
      said: 'Running',
    }))?.pills ?? [];
  const { container } = await render(ItemPill, { pill });
  const link = container.querySelector('.linked-pr') as HTMLElement;

  expect(link.className).toBe('linked-pr with-ci');
  expect(tree(link)).toMatchObject({
    kids: ['#12', ' ', { class: 'ci-pill none' }],
  });
});

test('a row pill with no pipeline is the number alone', async () => {
  const pill = await rowPill(pr());

  expect(pill.className).toBe('linked-pr linked-ref');
  expect(tree(pill)).toMatchObject({ kids: ['#12'] });
  expect(pill.textContent).toBe('#12');
});

test('a title is text in the tip, never markup', async () => {
  const tip = (await drawRow([pr({ title: '<b>bold</b>' })])).querySelector(
    '[role="tooltip"]',
  );

  expect(tip?.children).toHaveLength(0);
  expect(tip?.textContent).toBe(
    '<b>bold</b>\nCloses this issue when it merges',
  );
});

const many = (n: number) =>
  Array.from({ length: n }, (_, i) => pr({ number: i + 1 }));
const leads = (row: Element) =>
  [...row.querySelectorAll('.linked-pr-lead')].map((l) =>
    l.textContent?.trim(),
  );

test('three numbers have no count behind them, and the lead is said once', async () => {
  const row = await drawRow(many(3), noCi, 'closes', 'three');

  expect(
    [...row.querySelectorAll('.linked-pr')].map((p) => p.textContent),
  ).toEqual(['#1', '#2', '#3']);
  expect(leads(row)).toEqual(['Closed by']);
  expect(row.querySelector('.linked-pr-more')).toBeNull();
});

test('more than three keep the rest behind a +N button that opens the related list', async () => {
  const opened: string[] = [];
  const { container } = await render(ItemPills, {
    rows: [
      linkedRow('eight', REPO, many(8), noCi),
    ] as unknown as PillRow<unknown>[],
    onopen: () => {},
    onmore: (id: string) => opened.push(id),
  });
  const more = container.querySelector<HTMLButtonElement>('.linked-pr-more');

  expect(
    [...container.querySelectorAll('.linked-pr')].map((p) => p.textContent),
  ).toEqual(['#1', '#2', '#3']);
  expect(more?.textContent?.trim()).toBe('+5');
  expect(more?.type).toBe('button');
  expect(more?.getAttribute('aria-label')).toBe(
    '5 more, open the related list',
  );

  more?.click();
  expect(opened).toEqual(['related-more-eight:closes']);
});

test('closes then refs share the three: each lead once, strong then muted', async () => {
  const { container } = await render(ItemPills, {
    rows: [
      linkedRow('mix', REPO, many(2), noCi),
      linkedRow(
        'mix',
        REPO,
        [pr({ number: 7 }), pr({ number: 8 })],
        noCi,
        'refs',
      ),
    ] as unknown as PillRow<unknown>[],
    onopen: () => {},
    onmore: () => {},
  });

  expect(leads(container)).toEqual(['Closed by', 'Refs']);
  expect(
    [...container.querySelectorAll('.linked-pr-lead')].map((l) => l.className),
  ).toEqual([
    expect.stringContaining('strong'),
    expect.stringContaining('muted'),
  ]);
  expect(
    [...container.querySelectorAll('.linked-pr')].map((p) => p.textContent),
  ).toEqual(['#1', '#2', '#7']);
  expect(container.querySelector('.linked-pr-more')?.textContent?.trim()).toBe(
    '+1',
  );
});

test('a number is its own target at least 24px tall', async () => {
  const row = await drawRow(many(1), noCi, 'closes', 'target');
  const box = row.querySelector('.linked-pr')?.getBoundingClientRect();

  expect(box?.height).toBeGreaterThanOrEqual(24);
});

test('a number answers the pointer with its tip and keeps it while the pointer is on it', async () => {
  const row = await drawRow([pr({ title: 'A title' })]);
  const host = row.querySelector('.pill-tip-host') as HTMLElement;
  const tip = host.querySelector('.pill-tip') as HTMLElement;

  expect(host.classList.contains('ref-host')).toBe(true);
  // The tip alone says the title: no native title doubles it.
  expect(row.querySelector('.linked-pr')?.getAttribute('title')).toBeNull();
  expect(getComputedStyle(tip).display).toBe('none');
  // The tip is gated on a pointer that can hover. Without one it never opens,
  // and the poll below would report only its display (#8413).
  expect(matchMedia('(hover: hover)').matches).toBe(true);

  await userEvent.hover(host.querySelector('.linked-pr') as HTMLElement);
  await expect.poll(() => getComputedStyle(tip).display).not.toBe('none');
  expect(getComputedStyle(tip).pointerEvents).toBe('auto');

  // Moving onto the tip keeps it open (WCAG 1.4.13).
  await userEvent.hover(tip);
  await expect.poll(() => getComputedStyle(tip).display).not.toBe('none');
});
