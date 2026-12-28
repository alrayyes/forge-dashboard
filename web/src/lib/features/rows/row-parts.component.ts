import { expect, test, vi } from 'vitest';
import type { IssueItem, PullRequestItem } from '#lib/data/wire.js';
import { buildWaitChip, queuedChip } from '#lib/wait-chip.js';
import { createRowParts } from './row-parts.js';

// The "+N" on a row opens the item's dialog at its Related band (#5888): the
// row hands its pop-up the flag that says so. Every other input of the page is
// a stand-in that answers nothing, since only the two open calls are pinned.

const nothing: unknown = new Proxy(() => null, {
  get: () => nothing,
  apply: () => null,
});

function parts() {
  const openDetailsDialog = vi.fn();
  const openIssueDialog = vi.fn();
  const page = new Proxy(
    {
      openDetailsDialog,
      openIssueDialog,
      view: () => 'pulls',
      ciPillProps: () => ({ status: 'none', model: {} }),
      attributeChips: () => [],
    },
    {
      get: (target, name) =>
        (target as Record<string, unknown>)[name as string] ?? nothing,
    },
  );
  return {
    openDetailsDialog,
    openIssueDialog,
    parts: createRowParts(
      page as unknown as Parameters<typeof createRowParts>[0],
    ),
  };
}

const pr = {
  forge: 'github',
  repo: 'a/b',
  number: 4,
  closesIssues: [],
  refsIssues: [],
} as unknown as PullRequestItem;
const issue = {
  forge: 'github',
  repo: 'a/b',
  number: 9,
  linkedPullRequests: [],
  referencedByPullRequests: [],
} as unknown as IssueItem;

// Auto-update beside a live Merge asks the pill's own read whether the row is
// running (#7714), never the snapshot: a row whose jobs have passed is not.
function mergeRow(
  status: string,
  over: Record<string, unknown> = {},
  itemOver: Record<string, unknown> = {},
) {
  const switchOffer = { on: false };
  const page = new Proxy(
    {
      view: () => 'pulls',
      isSettled: () => false,
      mergeOffer: () => ({ kind: 'merge' }),
      rowActionCell: (_pr: unknown, _settled: boolean, merge: unknown) => merge,
      rebaseBesideMerge: () => null,
      conflictWarnsAlone: () => false,
      rowCancelOffer: () => null,
      rowEnableOffer: () => null,
      rowAutoUpdateOffer: () => switchOffer,
      rowCloseOffer: () => null,
      rowUpdateBranch: () => null,
      ciPillProps: () => ({ status, model: {} }),
      attributeChips: () => [],
      mergeState: {},
      closeState: {},
      ...over,
    },
    {
      get: (target, name) =>
        (target as Record<string, unknown>)[name as string] ?? nothing,
    },
  );
  const p = createRowParts(
    page as unknown as Parameters<typeof createRowParts>[0],
  );
  const item = {
    ...(pr as object),
    ci: 'pending',
    allowedActions: [],
    ...itemOver,
  } as unknown as PullRequestItem;
  const part = p.pullPart(item);
  return { offer: part.row.autoUpdate, switchOffer, part };
}

test('a running row with a live Merge draws the Auto-update switch', () => {
  const { offer, switchOffer } = mergeRow('pending');
  expect(offer).toBe(switchOffer);
});

test('a row the jobs say has passed draws none, whatever the snapshot says', () => {
  expect(mergeRow('success').offer).toBeNull();
});

test('a running row with open threads draws none: its pill leaves no room', () => {
  expect(mergeRow('pending', {}, { unresolvedThreads: 2 }).offer).toBeNull();
  expect(
    mergeRow('pending', {}, { unresolvedThreads: 0 }).offer,
  ).not.toBeNull();
});

test('a row with no pipeline draws none', () => {
  expect(mergeRow('none').offer).toBeNull();
});

// Update branch takes one of the row's two places only while one is free, and
// stands left of the main control (#8472).
const update = { kind: 'open', press: () => {} };

test('a row whose Merge leaves a place draws Update branch', () => {
  const { part } = mergeRow('success', { rowUpdateBranch: () => update });
  expect(part.row.update).toBe(update);
});

test('a row whose two places are taken leaves Update branch to the pop-up', () => {
  const { part } = mergeRow('success', {
    rowUpdateBranch: () => update,
    rowCloseOffer: () => ({ kind: 'open' }),
  });
  expect(part.row.update).toBeNull();
});

test('a built main control is appended after Update branch, so it stands to its right', () => {
  const built = document.createElement('button');
  const { part } = mergeRow('success', {
    rowUpdateBranch: () => update,
    mergeOffer: () => null,
    rowActionCell: () => built,
  });
  expect(part.row.update).toBe(update);
  expect(part.built.leading).toEqual([]);
  expect(part.built.actions).toEqual([built]);
});

// #5879: a waiting step says why to a screen reader only, not in a note.
test('a step of a stack carries the reason it waits', () => {
  const message = 'Stacked on #3. Merge that one first.';
  const blocked = [{ action: 'merge', blocked: { code: 'stacked', message } }];
  const { part } = mergeRow(
    'success',
    {},
    { stack: { position: 2, size: 2 }, allowedActions: blocked },
  );
  expect(part.row.waitsOn).toBe(message);
  expect(
    mergeRow('success', {}, { allowedActions: blocked }).part.row.waitsOn,
  ).toBeUndefined();
});

test("a pull request row's +N opens its dialog at the Related band", () => {
  const { parts: p, openDetailsDialog } = parts();
  p.pullPart(pr).row.onOpenRelated?.('x');
  expect(openDetailsDialog).toHaveBeenCalledWith(pr, 'x', '', false, true);
});

test("an issue row's progress and blocked chips open its dialog at that section", () => {
  const { parts: p, openIssueDialog } = parts();
  const part = p.issuePart(issue);
  if (part.kind !== 'row') throw new Error('expected a row');
  part.row.onOpenSection?.('sub-issues', 'x');
  part.row.onOpenSection?.('blocked-by', 'y');
  expect(openIssueDialog).toHaveBeenCalledWith(
    issue,
    'x',
    '',
    false,
    'sub-issues',
  );
  expect(openIssueDialog).toHaveBeenCalledWith(
    issue,
    'y',
    '',
    false,
    'blocked-by',
  );
});

test("an issue row's +N opens its dialog at the Related band", () => {
  const { parts: p, openIssueDialog } = parts();
  const part = p.issuePart(issue);
  if (part.kind !== 'row') throw new Error('expected a row');
  part.row.onOpenRelated?.('x');
  expect(openIssueDialog).toHaveBeenCalledWith(issue, 'x', '', true);
});

// A row carried over from earlier data draws one chip, the waiting chip, and
// not the marker beside it (#6880).
const marker = {
  name: 'earlier-data',
  label: 'Earlier data',
  stale: { forge: 'github', message: 'Why this is old.', id: 'why-4' },
};

function carried(over: Record<string, unknown> = {}) {
  return mergeRow('success', {
    attributeChips: () => [marker, { name: 'bot', label: 'Bot' }],
    mergeFacts: () => ({ lineSaysChecking: true }),
    autoMergeWaitChip: () => null,
    queuedWaitChip: () => null,
    unarmedWaitChip: () => null,
    ...over,
  }).part;
}

const otherChip = () => {
  const chip = document.createElement('div');
  chip.textContent = 'other';
  return chip;
};

const chipNames = (part: ReturnType<typeof carried>) =>
  part.row.chips.map((chip) => chip.name);

test.each([
  ['nothing else', {}],
  ['an unarmed wait', { unarmedWaitChip: otherChip }],
  ['an armed wait', { autoMergeWaitChip: otherChip }],
])('a carried-over row with %s draws one waiting chip', (_, over) => {
  const part = carried(over);
  const chip = part.built.wait as HTMLElement;
  expect(chip.querySelector('.wait-chip-label')?.textContent).toBe(
    'Waiting for the forge',
  );
  expect(chip.querySelector('.wait-chip-detail')?.textContent).toBe(
    'Earlier data',
  );
  expect(chip.classList).toContain('earlier-data');
  expect(chip.dataset.state).toBe('waiting');
  expect(chip.getAttribute('aria-label')).toBe('Waiting for the forge, a/b#4');
  expect(chip.querySelector('#why-4')?.textContent).toBe('Why this is old.');
  expect(chipNames(part)).toEqual(['bot']);
  // The chip no longer says it is checking, so the merge state may.
  expect(part.row.merge?.lineSaysChecking).toBe(false);
});

// The queued action keeps its chip and Cancel, and that chip says the rest.
test('a carried-over row with a queued action says Earlier data in its chip', () => {
  const queued = buildWaitChip(
    queuedChip({ time: '14:32', at: '14:32 UTC', verb: 'update' }),
    { source: 'queued', subject: 'a/b#4' },
  );
  const part = carried({ queuedWaitChip: () => queued });
  const chip = part.built.wait as HTMLElement;
  expect(chip).toBe(queued);
  expect(chip.querySelector('.wait-chip-label')?.textContent).toBe(
    'Queued · 14:32',
  );
  expect(chip.querySelector('.wait-chip-detail')?.textContent).toBe(
    'Earlier data',
  );
  expect(chip.classList).toContain('earlier-data');
  expect(chip.querySelector('#why-4')?.textContent).toBe('Why this is old.');
  expect(chip.querySelector('.wait-chip-tip')?.textContent).toContain(
    "The forge's rate limit resets at 14:32 UTC.",
  );
  expect(chipNames(part)).toEqual(['bot']);
});

test('a row with current data keeps its own wait chip', () => {
  const own = otherChip();
  const part = carried({
    attributeChips: () => [],
    unarmedWaitChip: () => own,
  });
  expect(part.built.wait).toBe(own);
  expect(part.row.merge?.lineSaysChecking).toBe(true);
});
