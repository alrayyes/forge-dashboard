/// <reference types="bun" />
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { parseAddressFilters } from './features/filters/index.js';
import { resetFilters, setDrafts, setSharedControl } from './filter-wiring';
import {
  applyServerState,
  currentPage,
  heldPicks,
  holdStale,
  leavePage,
  loadState,
  reconcilePick,
  saveState,
  startFilterVisit,
  watchRows,
} from './filters';

// #6196: a list page's address can set its filters for that visit, without
// writing them over the saved ones.

const SAVED = {
  shared: { repo: 'github:acme/saved', label: 'kept', groupBy: 'repo' },
  pr: { review: 'ready' },
  issue: { hideDependencyDashboard: '' },
  view: { sort: 'repo' },
  branches: {},
  rev: 3,
};

let cookie = '';
let writes = 0;
let puts: Record<string, Record<string, string>>[] = [];
const realFetch = globalThis.fetch;
const realDocument = (globalThis as { document?: unknown }).document;

beforeEach(() => {
  cookie = `forge-board-filters=${encodeURIComponent(JSON.stringify(SAVED))}`;
  writes = 0;
  puts = [];
  Object.assign(globalThis, {
    document: {
      get cookie() {
        return cookie;
      },
      set cookie(value: string) {
        writes++;
        cookie = value.split(';')[0];
      },
    },
  });
  globalThis.fetch = (async (_url: string, init?: RequestInit) => {
    puts.push(JSON.parse(String(init?.body)));
    return new Response(null, { status: 204 });
  }) as unknown as typeof fetch;
});

afterEach(() => {
  globalThis.fetch = realFetch;
  Object.assign(globalThis, { document: realDocument });
});

const written = () =>
  JSON.parse(decodeURIComponent(cookie.slice(cookie.indexOf('=') + 1)));

describe('parseAddressFilters', () => {
  test('reads every filter', () => {
    expect(
      parseAddressFilters(
        '?forge=github&repo=github:Acme/App&repo=forgejo:me/x&label=Kind%2FBug' +
          '&author=github:Ann&milestone=t:V1&milestone=none&title=crash' +
          '&created=1440&updated=10080&ci=failing&merge=conflicting' +
          '&review=ready&auto-merge=on&refs=no',
      ),
    ).toEqual({
      shared: {
        forge: 'github',
        repo: 'github:acme/app\nforgejo:me/x',
        label: 'kind/bug',
        author: 'github:ann',
        milestone: 't:v1\nnone',
        title: 'crash',
        created: '1440',
        updated: '10080',
      },
      pr: {
        ci: 'failing',
        merge: 'conflicting',
        review: 'ready',
        autoMerge: 'on',
        refs: 'no',
      },
      issue: { refBy: 'no' },
      view: {},
    });
  });

  test('reads closes and refs for both pages', () => {
    for (const value of ['closes', 'refs'])
      expect(parseAddressFilters(`?refs=${value}`)).toEqual({
        shared: {},
        pr: { refs: value },
        issue: { refBy: value },
        view: {},
      });
  });

  test('ignores unknown names and values', () => {
    expect(
      parseAddressFilters(
        '?ci=ready&merge=nope&review=&auto-merge=maybe&refs=1&created=5&from=me' +
          '&repo=acme/app&author=ann&milestone=v1&forge=No%20Such&pr=x&x=1',
      ),
    ).toBeNull();
  });

  test('keeps the known values beside unknown ones', () => {
    expect(parseAddressFilters('?ci=failing&repo=bogus')).toEqual({
      shared: {},
      pr: { ci: 'failing' },
      issue: {},
      view: {},
    });
  });

  test('an address without filters is null', () => {
    expect(parseAddressFilters('')).toBeNull();
    expect(parseAddressFilters('?pr=github/a/b/1')).toBeNull();
  });
});

describe('startFilterVisit', () => {
  test('shows the address filters alone, keeping how the list is laid out', () => {
    const state = loadState();
    startFilterVisit(state, '?ci=failing');
    expect(state.shared).toEqual({ groupBy: 'repo' });
    expect(state.pr).toEqual({ ci: 'failing' });
    expect(state.issue).toEqual({ hideDependencyDashboard: '1' });
    expect(state.view).toEqual({ sort: 'repo' });
    expect(writes).toBe(0);
    expect(puts).toEqual([]);
  });

  test('reads the title as the box saves it: lower case and capped', () => {
    const state = loadState();
    startFilterVisit(state, `?title=CRASH${'x'.repeat(300)}`);
    expect(state.shared.title).toBe(`crash${'x'.repeat(195)}`);
  });

  test('leaves the saved filters alone when the address has none', () => {
    const state = loadState();
    startFilterVisit(state, '?pr=github/a/b/1');
    expect(state.shared.repo).toBe('github:acme/saved');
  });

  test('a save keeps the saved filters the person did not change', () => {
    const state = loadState();
    startFilterVisit(state, '?ci=failing&repo=github:acme/app');
    setSharedControl(state, 'title', 'mine');
    saveState(state);
    for (const copy of [written(), puts[0]]) {
      expect(copy.shared).toEqual({ ...SAVED.shared, title: 'mine' });
      expect(copy.pr).toEqual(SAVED.pr);
      expect(copy.issue).toEqual(SAVED.issue);
    }
  });

  test('a changed filter is saved', () => {
    const state = loadState();
    startFilterVisit(state, '?repo=github:acme/app');
    setSharedControl(state, 'repo', 'github:acme/other');
    saveState(state);
    expect(written().shared.repo).toBe('github:acme/other');
  });

  test('Clear filters saves the cleared filters', () => {
    const state = loadState();
    startFilterVisit(state, '?ci=failing');
    resetFilters(state, {
      hideDependencyDashboard: false,
      ignoreTitles: false,
    });
    saveState(state);
    expect(written().shared).toEqual({});
    expect(written().pr).toEqual({});
  });

  test('a late server copy updates the saved filters, not the shown ones', () => {
    const state = loadState();
    startFilterVisit(state, '?ci=failing');
    applyServerState(state, {
      shared: { repo: 'github:acme/server' },
      pr: { ci: 'passing' },
      view: { sort: 'age' },
    });
    expect(state.shared.repo).toBeUndefined();
    expect(state.pr).toEqual({ ci: 'failing' });
    expect(state.view.sort).toBe('age');
    saveState(state);
    expect(written().shared.repo).toBe('github:acme/server');
    expect(written().pr).toEqual({ ...SAVED.pr, ci: 'passing' });
  });

  test('a save sent after leaving the page still keeps the saved filters', () => {
    const state = loadState();
    startFilterVisit(state, '?ci=failing');
    leavePage(currentPage());
    loadState();
    saveState(state);
    expect(puts[0].pr).toEqual(SAVED.pr);
  });

  test('an address pick the page does not offer is dropped, not held', () => {
    const state = loadState();
    startFilterVisit(state, '?repo=github:no/where&created=60');
    reconcilePick(state, 'repo', ['github:acme/app'], true);
    holdStale(state, 'shared', 'created');
    expect(state.shared.repo).toBe('');
    expect(state.shared.created).toBe('');
    expect(heldPicks()).toEqual([]);
  });

  test('address values wait for rows, then drop unsaved', () => {
    const state = loadState();
    let rows = false;
    startFilterVisit(state, '?repo=github:acme/app&created=60');
    watchRows(state, () => rows);
    expect(reconcilePick(state, 'repo', [], false)).toBe(false);
    holdStale(state, 'shared', 'created');
    expect(state.shared.repo).toBe('github:acme/app');
    expect(state.shared.created).toBe('60');

    // With rows in, a pick not on offer goes, the saved one kept.
    rows = true;
    expect(reconcilePick(state, 'repo', [], false)).toBe(true);
    expect(state.shared.repo).toBe('');
  });
});

// #6197: an Insights link also has to leave drafts out and match the issue
// chart's Dependency Dashboard choice, without saving either.
describe('drafts and the Dependency Dashboard in the address', () => {
  const view = () => written().view as Record<string, string | undefined>;
  const withDrafts = () => {
    cookie = `forge-board-filters=${encodeURIComponent(
      JSON.stringify({ ...SAVED, view: { sort: 'repo', drafts: '1' } }),
    )}`;
  };

  test('reads both', () => {
    const read = parseAddressFilters('?drafts=no&dependency-dashboard=show');
    expect(read?.view).toEqual({ drafts: '' });
    expect(read?.issue).toEqual({ hideDependencyDashboard: '' });
    const other = parseAddressFilters('?drafts=yes&dependency-dashboard=hide');
    expect(other?.view).toEqual({ drafts: '1' });
    expect(other?.issue).toEqual({ hideDependencyDashboard: '1' });
    expect(parseAddressFilters('?drafts=maybe')).toBeNull();
  });

  test('leaves drafts out for the visit and keeps the saved choice', () => {
    withDrafts();
    const state = loadState();
    startFilterVisit(state, '?drafts=no');
    expect(state.view).toEqual({ sort: 'repo', drafts: '' });
    applyServerState(state, { view: { drafts: '1' } });
    expect(state.view.drafts).toBe('');
    saveState(state);
    expect(view().drafts).toBe('1');
  });

  test('an address that does not name drafts leaves them as saved', () => {
    withDrafts();
    const state = loadState();
    startFilterVisit(state, '?ci=failing');
    expect(state.view.drafts).toBe('1');
  });

  test('a change on the page saves the drafts choice', () => {
    withDrafts();
    const state = loadState();
    startFilterVisit(state, '?drafts=no');
    setDrafts(state, false);
    saveState(state);
    expect(view().drafts).toBe('');
  });
});
