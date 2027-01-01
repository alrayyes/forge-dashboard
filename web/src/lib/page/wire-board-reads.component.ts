import { afterEach, expect, test } from 'vitest';
import * as Filters from '#lib/filters.js';
import { type BoardReadsPage, wireBoardReads } from './wire-board-reads';

// What the page wires for how the board reads: that each input made after this is
// called, or changed after it, is read when used, and that stopping it lets go of
// the buttons. Moved out of Dashboard.svelte's startDashboard (#6994).

// The saved choice rides a cookie, so each state starts with drafts off.
function fresh() {
  const state = Filters.loadState();
  state.view.drafts = '';
  return state;
}

function setup() {
  document.body.innerHTML = `
    <button id="force-refresh-button"></button>
    <button id="show-drafts-toggle"></button>
    <span id="drafts-hidden-count" hidden></span>`;
  const s = {
    state: fresh(),
    snapshotPage: { name: 'first' } as unknown,
    hidden: 0,
    pages: [] as unknown[],
    errors: [] as string[],
    shown: [] as string[],
  };
  const dashboard = {
    get hiddenDrafts() {
      return s.hidden;
    },
    forges: [],
    apply: (_data: unknown, page: unknown) => {
      s.pages.push(page);
      return false;
    },
  };
  const page = {
    dashboard,
    connection: { hooks: {} },
    updating: { restarting: () => {}, readFailed: () => ({}) },
    sharedState: () => s.state,
    snapshotPage: () => s.snapshotPage,
    keepFocusAcross: (draw: () => void) => draw(),
    showError: (message: string) => s.errors.push(message),
  } as unknown as BoardReadsPage;
  const reads = wireBoardReads(page);
  return { s, page, reads };
}

const button = (id: string) => document.getElementById(id) as HTMLButtonElement;
let stop: (() => void) | undefined;
afterEach(() => {
  stop?.();
  stop = undefined;
  document.body.innerHTML = '';
});

test('returns what the page reads from the reads', () => {
  const { reads } = setup();
  stop = () => reads.stop();
  for (const name of [
    'feed',
    'draftsButton',
    'draftsOn',
    'withDrafts',
    'syncDraftsToggle',
    'draftsPreferenceArrived',
    'apply',
    'refreshNow',
    'refreshSnapshot',
    'refreshBoard',
    'start',
    'stop',
  ])
    expect(reads, name).toHaveProperty(name);
});

test('the drafts choice follows the saved filters read when used', () => {
  const { s, reads } = setup();
  stop = () => reads.stop();
  expect(reads.draftsOn()).toBe(false);
  s.state = fresh();
  s.state.view.drafts = '1';
  expect(reads.draftsOn()).toBe(true);
  expect(reads.withDrafts('/a')).toBe('/a?includeDrafts=true');
});

test('pressing the toggle saves the choice on the filters read at that time', () => {
  const { s, reads } = setup();
  stop = () => reads.stop();
  const later = fresh();
  s.state = later;
  button('show-drafts-toggle').click();
  expect(later.view.drafts).toBe('1');
  expect(reads.draftsOn()).toBe(true);
});

test('the hidden drafts count is read when the toggle is drawn', () => {
  const { s, reads } = setup();
  stop = () => reads.stop();
  s.hidden = 3;
  reads.syncDraftsToggle();
  expect(document.getElementById('drafts-hidden-count')?.textContent).toBe(
    '3 hidden',
  );
});

test('a snapshot is applied with the snapshot page made after this', () => {
  const { s, reads } = setup();
  stop = () => reads.stop();
  const later = { name: 'later' };
  s.snapshotPage = later;
  reads.apply({ generatedAt: 'x' } as never);
  expect(s.pages).toEqual([later]);
});

test('a refresh that fails says so through the page error reader at that time', async () => {
  const real = window.fetch;
  window.fetch = (() =>
    Promise.reject(new Error('down'))) as unknown as typeof fetch;
  const { s, page, reads } = setup();
  stop = () => {
    window.fetch = real;
    reads.stop();
  };
  (page as { showError: (m: string) => void }).showError = (m) =>
    s.shown.push(m);
  button('force-refresh-button').click();
  await expect.poll(() => s.shown.length).toBe(1);
  expect(s.shown[0]).toContain('Could not refresh');
  expect(s.errors).toEqual([]);
});

test('stopping lets go of the drafts toggle', () => {
  const { s, reads } = setup();
  reads.stop();
  button('show-drafts-toggle').click();
  expect(s.state.view.drafts).not.toBe('1');
});
