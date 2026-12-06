import { expect, test } from 'vitest';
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
    row: linkedRow(
      key,
      REPO,
      list,
      renderCi,
      relation,
    ) as unknown as PillRow<unknown>,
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
const relationWord = span('linked-pr-relation', 'closes');

test('a cross-repo pill puts the repo and the number in their own nodes, the rest around them', async () => {
  const pill = await rowPill(
    pr({ repo: 'alrayyes/other', kind: 'pullRequest', state: 'merged' }),
  );

  expect(tree(pill)).toEqual({
    tag: 'button',
    class: 'linked-pr',
    kids: [
      relationWord,
      ' PR ',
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
    kids: [relationWord, ' PR #12 · ', span('linked-pr-merged', 'Merged')],
  });
});

test('the relation leads the text when the repo follows it', async () => {
  expect(tree(await rowPill(pr({ repo: 'alrayyes/other' })))).toMatchObject({
    kids: [relationWord, ' ', { class: 'linked-pr-ref' }],
  });
});

test('a same-repo pill is the relation and one plain text node', async () => {
  expect(
    tree(await rowPill(pr({ kind: 'pullRequest', state: 'open' }))),
  ).toMatchObject({ kids: [relationWord, ' PR #12 · Open'] });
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

test('the pipeline badge follows the text after a space', async () => {
  const badge = {
    model: ciPillModel({ cls: 'none', glyph: '', word: 'Running' }),
  };
  const pill = await rowPill(pr(), () => ({
    badge,
    label: 'Running',
    said: 'Running',
  }));

  expect(pill.className).toBe('linked-pr with-ci');
  expect(tree(pill)).toMatchObject({
    kids: [relationWord, ' #12', ' ', { class: 'ci-pill none' }],
  });
});

test('a pill with no pipeline has neither space, badge nor class', async () => {
  const pill = await rowPill(pr());

  expect(pill.className).toBe('linked-pr');
  expect(tree(pill)).toMatchObject({ kids: [relationWord, ' #12'] });
  expect(pill.textContent).toBe('closes #12');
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

test('two pills have no count behind them', async () => {
  const row = await drawRow(many(2), noCi, 'closes', 'two');

  expect(row.querySelectorAll('.linked-pr')).toHaveLength(2);
  expect(row.querySelector('.linked-pr-more')).toBeNull();
});

test('more than two keep the rest behind a count that names them', async () => {
  const row = await drawRow(many(5), noCi, 'mentions', 'five');
  const more = row.querySelector<HTMLButtonElement>('.linked-pr-more');

  expect(
    [...row.querySelectorAll('.linked-pr')].map((p) => p.textContent),
  ).toEqual(['mentions #1', 'mentions #2']);
  expect(more?.textContent).toBe('3 more');
  expect(more?.type).toBe('button');
  expect(more?.getAttribute('class')).toBe('linked-pr-more');
  expect(more?.getAttribute('aria-label')).toBe(
    '3 more pull requests that mention this issue',
  );
});

test('a ref pill that was held back is focused through its host', async () => {
  const row = await drawRow(many(3), noCi, 'refs', 'held-ref');

  row.querySelector<HTMLButtonElement>('.linked-pr-more')?.click();

  const host = row.querySelectorAll('.pill-tip-host')[2];
  expect(document.activeElement).toBe(host.querySelector('.linked-pr'));
});
