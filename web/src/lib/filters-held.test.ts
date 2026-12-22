/// <reference types="bun" />
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import {
  applyServerState,
  holdStale,
  loadState,
  releaseAllHeld,
  releaseHeld,
  type SharedFilterState,
  saveState,
} from './filters';

// A pick the page does not offer is cleared on that page only and stays in the
// saved copy, so the page that does offer it finds it set (#1620). saveState
// writes a cookie and a PUT, so both are stubbed here.
// https://github.com/alrayyes/forge-dashboard/issues/1620

let puts: SharedFilterState[] = [];
const realFetch = globalThis.fetch;

beforeEach(() => {
  puts = [];
  releaseAllHeld();
  Object.assign(globalThis, { document: { cookie: '' } });
  globalThis.fetch = ((_url: string, init?: RequestInit) => {
    puts.push(JSON.parse(String(init?.body)));
    return Promise.resolve(new Response('{}'));
  }) as typeof fetch;
});

afterEach(() => {
  globalThis.fetch = realFetch;
  releaseAllHeld();
});

function stateWith(author: string): SharedFilterState {
  return { shared: { author }, pr: {}, issue: {}, view: {} };
}

describe('holdStale', () => {
  test('clears the pick in state but saves it', () => {
    const state = stateWith('github:ryan');
    holdStale(state, 'shared', 'author');
    expect(state.shared.author).toBe('');

    saveState(state);
    expect(puts.at(-1)?.shared.author).toBe('github:ryan');
    expect(loadState().shared.author).toBe('github:ryan');
  });

  test('a pick the user changed afterwards is saved as it is', () => {
    const state = stateWith('github:ryan');
    holdStale(state, 'shared', 'author');
    releaseHeld('shared', 'author');
    state.shared.author = 'github:claude';

    saveState(state);
    expect(puts.at(-1)?.shared.author).toBe('github:claude');
  });

  test('choosing nothing ends the hold instead of bringing the pick back', () => {
    const state = stateWith('github:ryan');
    holdStale(state, 'shared', 'author');
    releaseHeld('shared', 'author');

    saveState(state);
    expect(puts.at(-1)?.shared.author).toBe('');
  });

  test('a value that was never set is not held', () => {
    const state = stateWith('');
    holdStale(state, 'shared', 'author');

    saveState(state);
    expect(puts.at(-1)?.shared.author).toBe('');
  });
});

describe('applyServerState with a held pick', () => {
  test('the server copy that agrees with the held pick leaves it cleared', () => {
    const state = stateWith('github:ryan');
    holdStale(state, 'shared', 'author');

    applyServerState(state, stateWith('github:ryan'));
    expect(state.shared.author).toBe('');
  });

  test('another device with a different pick wins and ends the hold', () => {
    const state = stateWith('github:ryan');
    holdStale(state, 'shared', 'author');

    applyServerState(state, stateWith('github:sam'));
    expect(state.shared.author).toBe('github:sam');
    saveState(state);
    expect(puts.at(-1)?.shared.author).toBe('github:sam');
  });

  test('still merges key by key, keeping what the server did not mention', () => {
    const state: SharedFilterState = {
      shared: { repo: 'github:a/b' },
      pr: {},
      issue: { hideDependencyDashboard: '1' },
      view: {},
    };
    applyServerState(state, { shared: { author: 'github:sam' } });
    expect(state.shared).toEqual({ repo: 'github:a/b', author: 'github:sam' });
    expect(state.issue.hideDependencyDashboard).toBe('1');
  });
});

describe('applyServerState with an old closing-link choice', () => {
  test('is dropped, whatever it holds (#3655)', () => {
    const state: SharedFilterState = {
      shared: {},
      pr: {},
      issue: {},
      view: {},
    };
    applyServerState(state, {
      pr: { closes: 'yes' },
      issue: { closedBy: 'no' },
    });
    expect(state.pr.closes).toBeUndefined();
    expect(state.issue.closedBy).toBeUndefined();
  });
});

describe('applyServerState with a refs choice', () => {
  const empty = (): SharedFilterState => ({
    shared: {},
    pr: {},
    issue: {},
    view: {},
  });

  test('a saved value other than yes or no reads as Any', () => {
    const state = empty();
    applyServerState(state, {
      pr: { refs: 'maybe' },
      issue: { refBy: 'maybe' },
    });
    expect(state.pr.refs).toBeUndefined();
    expect(state.issue.refBy).toBeUndefined();
  });

  test('yes and no are kept', () => {
    const state = empty();
    applyServerState(state, { pr: { refs: 'yes' }, issue: { refBy: 'no' } });
    expect(state.pr.refs).toBe('yes');
    expect(state.issue.refBy).toBe('no');
  });
});

describe('applyServerState with a From choice', () => {
  const empty = (): SharedFilterState => ({
    shared: {},
    pr: {},
    issue: {},
    view: {},
  });

  test('a saved value other than outside reads as Anyone', () => {
    const state = empty();
    applyServerState(state, { shared: { from: 'maybe' } });
    expect(state.shared.from).toBeUndefined();
  });

  test('outside is kept', () => {
    const state = empty();
    applyServerState(state, { shared: { from: 'outside' } });
    expect(state.shared.from).toBe('outside');
  });
});

describe('applyServerState with a Blocked choice', () => {
  const empty = (): SharedFilterState => ({
    shared: {},
    pr: {},
    issue: {},
    view: {},
  });

  test('a saved value other than can-start or blocked reads as Any', () => {
    const state = empty();
    applyServerState(state, { issue: { blocked: 'maybe' } });
    expect(state.issue.blocked).toBeUndefined();
  });

  test('can-start and blocked are kept', () => {
    for (const value of ['can-start', 'blocked']) {
      const state = empty();
      applyServerState(state, { issue: { blocked: value } });
      expect(state.issue.blocked).toBe(value);
    }
  });
});
