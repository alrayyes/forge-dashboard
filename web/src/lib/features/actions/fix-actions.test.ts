/// <reference types="bun" />
import { expect, test } from 'bun:test';
import { prKey } from '#lib/data/pull-key.js';
import type { ActionState, PullRequestItem } from '#lib/data/wire.js';
import { type FixActionsPage, wireFixActions } from './fix-actions';

// What the page wires for Update branch and the Dependabot and Renovate
// rebases. Moved out of Dashboard.svelte's startDashboard (#6994).

const item = { forge: 'github', repo: 'a/b', number: 4 } as PullRequestItem;

function setup() {
  const s = { seq: 7, inDialog: false, shown: [item] };
  const made: Record<string, ActionState>[] = [];
  const marks: string[] = [];
  let draws = 0;
  const listeners: string[] = [];
  const ctl = new AbortController();
  const page = {
    locks: {
      lockableMap: () => {
        const map: Record<string, ActionState> = {};
        made.push(map);
        return map;
      },
      proactiveActionLockReason: () => null,
      retryLockedAction: () => {},
      lockedActionButton: (label: string) => {
        const b = { textContent: label } as unknown as HTMLElement;
        return b;
      },
    },
    feedback: {} as never,
    recreateState: {},
    bulk: {
      markSent: (kind: string, key: string) => marks.push(`${kind}:${key}`),
      draw: () => {
        draws++;
      },
    },
    render: () => {},
    keepFocusAcross: (draw: () => void) => draw(),
    focusWaitChip: () => {},
    refusal: () => {},
    conflictReason: () => undefined,
    heldForReset: () => false,
    earlierWhyId: () => '',
    statusAreaId: () => '',
    scope: () => '',
    armConfirm: () => {},
    confirmArm: () => ({}) as never,
    footerButton: () => ({}) as never,
    reads: {
      apply: () => true,
      refreshBoard: async () => {},
      refreshSnapshot: async () => null,
    },
    feed: {
      refreshQuietly: async () => {},
      get seq() {
        return s.seq;
      },
    },
    shown: () => s.shown,
    inDialog: () => s.inDialog,
    doc: {
      addEventListener: (type: string) => {
        listeners.push(type);
      },
      removeEventListener: (type: string) => {
        listeners.push(`-${type}`);
      },
    },
    signal: ctl.signal,
  } as unknown as FixActionsPage;
  return { s, page, made, marks, listeners, ctl, draws: () => draws };
}

test('makes the four state maps in the order the page made them', () => {
  const { page, made } = setup();
  const fix = wireFixActions(page);
  expect(made).toHaveLength(4);
  expect(made[0]).toBe(fix.updateBranchState);
  expect(made[1]).toBe(fix.dependabotActionState);
  expect(made[2]).toBe(fix.renovateRebaseState);
  expect(made[3]).toBe(fix.cancelRenovateRebaseState);
});

test('updateRequested follows the update state after construction', () => {
  const { page } = setup();
  const fix = wireFixActions(page);
  expect(fix.updateRequested(item)).toBe(false);
  fix.updateBranchState[prKey(item)] = { phase: 'queued' } as ActionState;
  expect(fix.updateRequested(item)).toBe(true);
});

test('a queued request carries the fetch number read when it is made', () => {
  const { s, page } = setup();
  const { serverRequests } = wireFixActions(page);
  s.seq = 9;
  expect(serverRequests.queuedInfo(item).seq).toBe(9);
  s.seq = 12;
  expect(serverRequests.queuedInfo(item).seq).toBe(12);
});

test('the requested cell shows only while the dialog is open', () => {
  const { s, page } = setup();
  const { serverRequests } = wireFixActions(page);
  expect(serverRequests.requestedCell(true)).toBeNull();
  s.inDialog = true;
  expect(serverRequests.requestedCell(true)).not.toBeNull();
});

test('the bot menu listens on the page document until the page leaves', () => {
  const { page, listeners, ctl } = setup();
  wireFixActions(page);
  expect(listeners.length).toBeGreaterThan(0);
  const added = listeners.filter((l) => !l.startsWith('-'));
  ctl.abort();
  expect(listeners.filter((l) => l.startsWith('-')).length).toBe(added.length);
});
