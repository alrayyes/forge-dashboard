import { afterEach, expect, test } from 'vitest';
import { releasesState } from '#lib/releases-state.svelte.js';
import { defaultFilters } from '#lib/releases-view.js';
import { createBoardFactory } from './board.js';
import type { Part } from './board-draw.js';

// The pull request board as the Releases page's waiting list (#8065): every
// open release pull request its own filters keep, on one page, in the order
// served.

let root: HTMLElement;
afterEach(() => {
  root?.remove();
  releasesState.filters = defaultFilters();
  releasesState.waiting = [];
});

const pulls = Array.from({ length: 30 }, (_, i) => ({
  forge: i === 0 ? 'forgejo' : 'github',
  repo: i % 2 ? 'demo/b' : 'demo/a',
  number: 30 - i,
  title: `chore: release ${i}`,
  author: 'demo',
  labels: [],
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
}));

function setup() {
  const fields: { repo: boolean; author: boolean }[] = [];
  root = document.body.appendChild(document.createElement('div'));
  root.innerHTML = '<div id="pr-rows"></div><p id="pr-empty"></p>';
  let parts: Part[] = [];
  const createBoard = createBoardFactory({
    // Saved on the Pull requests page: none of it applies here.
    sharedState: {
      shared: {
        title: 'nothing like it',
        groupBy: 'repo',
        forge: 'forgejo',
        repo: 'github:demo/a',
        author: 'github:demo',
      },
      pr: { ci: 'failing' },
      issue: {},
      view: { sort: 'repo' },
    },
    dashboard: { repos: new Map() },
    view: () => 'releases',
    served: () => pulls,
    withSettings: (extra: Record<string, string>) => extra,
    setFields: (_: boolean, next: (typeof fields)[number]) => fields.push(next),
    fields: () => ({}),
    pager: () => {},
    aroundDraw: () => () => {},
    shown: () => {},
    drawn: () => {},
    choicesChanged: () => {},
    drawPulls: (next: Part[]) => {
      parts = next;
    },
    drawIssues: () => {},
  } as never);
  const board = createBoard('pr-rows', 'pr-empty', () => {}, true, 'pr', {
    ci: 'failing',
  });
  const numbers = () =>
    parts.map((p) =>
      p.kind === 'single' ? (p.item as { number: number }).number : p.kind,
    );
  return { board, numbers, fields };
}

test('draws every open release pull request, unpaged, in the order served', () => {
  const { board, numbers } = setup();
  board.setItems(pulls as never);
  expect(numbers()).toEqual(pulls.map((p) => p.number));
  expect(releasesState.waiting).toHaveLength(30);
});

test('keeps what the Releases filters keep, and still says all that are open', () => {
  const { board, numbers } = setup();
  releasesState.filters = { ...defaultFilters(), forge: 'forgejo' };
  board.setItems(pulls as never);
  expect(numbers()).toEqual([30]);
  expect(releasesState.waiting).toHaveLength(30);
});

// A repository or author picked on the Pull requests page narrows nothing here,
// so it settles no field either.
test('names the repository and author on every row whatever was saved', () => {
  const { board, fields } = setup();
  board.setItems(pulls as never);
  expect(fields.at(-1)).toMatchObject({ repo: true, author: true });
});
