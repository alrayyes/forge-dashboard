/// <reference types="bun" />
import { afterEach, beforeEach, expect, test } from 'bun:test';
import { prKey } from '#lib/data/pull-key.js';
import type { ActionState, PullRequestItem } from '#lib/data/wire.js';
import { type MergeClosePage, wireMergeClose } from './merge-close';

// What the page wires for Merge, Close, auto-merge and the confirm step. Moved
// out of Dashboard.svelte's startDashboard (#6994).

const real = globalThis.document;
const listeners: string[] = [];
beforeEach(() => {
  listeners.length = 0;
  globalThis.document = {
    addEventListener: (type: string) => listeners.push(type),
    removeEventListener: (type: string) => listeners.push(`-${type}`),
    querySelectorAll: () => [],
    getElementById: () => null,
  } as unknown as Document;
});
afterEach(() => {
  globalThis.document = real;
});

const item = { forge: 'github', repo: 'a/b', number: 4 } as PullRequestItem;

function setup() {
  const made: Record<string, ActionState>[] = [];
  const mergeState: Record<string, ActionState> = {};
  const announced: string[] = [];
  let renders = 0;
  const ctl = new AbortController();
  const page = {
    locks: {
      lockableMap: () => {
        const map: Record<string, ActionState> = {};
        made.push(map);
        return map;
      },
    },
    feedback: {} as never,
    mergeState,
    signal: ctl.signal,
    findShown: () => undefined,
    render: () => {
      renders++;
    },
    activeScope: () => '',
    confirmAnnounce: (message: string) => announced.push(message),
    mergeRun: {},
    mergeOffer: {},
    autoMergeRequests: {},
    autoMergeOffers: {},
    closeRun: {},
    closeOffer: {},
  } as unknown as MergeClosePage;
  return { page, made, mergeState, announced, ctl, renders: () => renders };
}

test('makes the auto-merge and close state maps in the order the page made them', () => {
  const { page, made } = setup();
  const wired = wireMergeClose(page);
  expect(made).toHaveLength(2);
  expect(made[0]).toBe(wired.autoMergeState);
  expect(made[1]).toBe(wired.closeState);
});

test('arming writes into the maps the page and the wiring share', () => {
  const { page, mergeState } = setup();
  const wired = wireMergeClose(page);
  const key = prKey(item);
  wired.armConfirm('merge', item);
  expect(mergeState[key]?.phase).toBe('confirming');
  wired.armConfirm('close', item);
  expect(wired.closeState[key]?.phase).toBe('confirming');
  wired.armConfirm('recreate', item);
  expect(wired.recreateState[key]?.phase).toBe('confirming');
});

test('arming announces through the page, naming the kind and the number', () => {
  const { page, announced } = setup();
  wireMergeClose(page).armConfirm('close', item);
  expect(announced).toEqual(['Confirm close of #4? Press Confirm or Cancel.']);
});

test('leaving the page disarms the armed step and clears its state', () => {
  const { page, mergeState, ctl } = setup();
  const wired = wireMergeClose(page);
  wired.armConfirm('merge', item);
  expect(mergeState[prKey(item)]).toBeDefined();
  ctl.abort();
  expect(mergeState[prKey(item)]).toBeUndefined();
});

test('the confirm step takes its document listeners off when the page leaves', () => {
  const { page, ctl } = setup();
  wireMergeClose(page);
  ctl.abort();
  expect(listeners).toContain('-click');
  expect(listeners).toContain('-keydown');
});

test('a disarm that needs a draw renders through the page, read when used', () => {
  const { page, renders } = setup();
  const wired = wireMergeClose(page);
  wired.armConfirm('merge', item);
  wired.confirmArm.disarm('cancel');
  expect(renders()).toBe(1);
});
