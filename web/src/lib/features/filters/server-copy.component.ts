import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { SharedFilterState } from '#lib/data/shared-filter-state.js';
import { leavePage, loadState } from './persistence.js';
import { loadServerCopy, type ServerCopyPage } from './server-copy.js';

// The saved copy arriving after the page loads, against the real persistence
// and a stubbed fetch. Moved out of Dashboard.svelte's startDashboard (#6994),
// behaviour unchanged.

let state: SharedFilterState;
let calls: string[];

function answer(copy: unknown) {
  vi.stubGlobal(
    'fetch',
    vi.fn(() =>
      Promise.resolve({ ok: true, json: () => Promise.resolve(copy) }),
    ),
  );
}

function page(over: Partial<ServerCopyPage> = {}): ServerCopyPage {
  return {
    sharedState: state,
    destroyed: () => false,
    restored: () => true,
    sayDroppedPicks: () => calls.push('said'),
    draftsPreferenceArrived: () => calls.push('drafts'),
    applyPending: () => calls.push('applyPending'),
    updateOptions: () => calls.push('updateOptions'),
    syncControls: () => calls.push('syncControls'),
    renderBoth: () => calls.push('renderBoth'),
    ...over,
  };
}

const settle = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => {
  document.cookie = 'fd_filters=; max-age=0';
  state = loadState();
  calls = [];
});
afterEach(() => {
  vi.unstubAllGlobals();
  leavePage(0);
});

test('a copy that differs is applied, then the page redraws in order', async () => {
  answer({ shared: { title: 'fix' } });
  loadServerCopy(page());
  await settle();
  expect(state.shared.title).toBe('fix');
  expect(calls).toEqual([
    'said',
    'drafts',
    'applyPending',
    'updateOptions',
    'syncControls',
    'renderBoth',
  ]);
});

test('a copy that changes nothing redraws nothing', async () => {
  answer({});
  loadServerCopy(page());
  await settle();
  expect(calls).toEqual(['said', 'drafts']);
});

test('before the controls are restored the state changes without a redraw', async () => {
  answer({ shared: { title: 'fix' } });
  loadServerCopy(page({ restored: () => false }));
  await settle();
  expect(state.shared.title).toBe('fix');
  expect(calls).toEqual(['said', 'drafts']);
});

test('a page that is gone ignores the answer', async () => {
  answer({ shared: { title: 'fix' } });
  loadServerCopy(page({ destroyed: () => true }));
  await settle();
  expect(state.shared.title).toBeFalsy();
  expect(calls).toEqual([]);
});
