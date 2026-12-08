/// <reference types="bun" />
import { afterEach, beforeEach, expect, test } from 'bun:test';
import { applyServerState, readCookieState, resetTouched } from './filters';

// A reload starts live: a pause saved by an earlier version is ignored, and
// the sort saved beside it is not.
// https://github.com/alrayyes/forge-dashboard/issues/6136

const saved = { view: { paused: '1', sort: 'created' } };
let had: unknown;

beforeEach(() => {
  had = (globalThis as { document?: unknown }).document;
  (globalThis as { document?: unknown }).document = {
    cookie: `forge-board-filters=${encodeURIComponent(JSON.stringify(saved))}`,
  };
  resetTouched();
});
afterEach(() => {
  (globalThis as { document?: unknown }).document = had;
});

test('a pause in the cookie is ignored and the sort is restored', () => {
  expect(readCookieState().view).toEqual({ sort: 'created' });
});

test('a pause in the saved copy on the server is ignored', () => {
  const state = readCookieState();
  applyServerState(state, saved);
  expect(state.view).toEqual({ sort: 'created' });
});
