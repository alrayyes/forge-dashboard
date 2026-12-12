/// <reference types="bun" />
import { expect, test } from 'bun:test';
import type { ActionState, PullRequestItem } from '#lib/data/wire.js';
import type { FeedbackStore } from '#lib/feedback.js';
import { createServerRequests } from './server-requests';

const bare = { forge: 'example', repo: 'o/r', number: 1 } as PullRequestItem;
const updating = (phase: string) =>
  ({
    ...bare,
    updateRequest: { phase, requestedAt: '2026-01-01T00:00:00Z' },
  }) as unknown as PullRequestItem;

function tracker() {
  const states = {
    dependabot: {} as Record<string, ActionState>,
    renovate: {} as Record<string, ActionState>,
    updateBranch: {} as Record<string, ActionState>,
  };
  const phases: string[] = [];
  const say = (entry: { phase?: string }) =>
    void phases.push(entry.phase ?? '');
  let seq = 1;
  const requests = createServerRequests({
    states,
    feedback: {
      start: say,
      update: (_key: string, change: { phase?: string }) => say(change),
      entries: () => [],
    } as unknown as FeedbackStore,
    seq: () => seq,
    shown: () => [],
    retry: {
      dependabot: () => {},
      renovate: () => {},
      updateBranch: () => {},
    },
    inDialog: () => false,
    lockedButton: () => ({}) as HTMLElement,
  });
  return {
    states,
    phases,
    requests,
    at: (next: number) => {
      seq = next;
    },
  };
}

test('a request this page never made is followed until the record goes', () => {
  const { states, phases, requests } = tracker();
  expect(requests.sync([updating('queued')], 1).size).toBe(1);
  expect(Object.keys(states.updateBranch)).toHaveLength(1);
  expect(requests.sync([bare], 2).size).toBe(1);
  expect(states.updateBranch).toEqual({});
  expect(phases).toEqual(['queued', 'done']);
});

test('a fetch that started before the server had it ends nothing', () => {
  const { states, requests, at } = tracker();
  requests.sync([updating('queued')], 1);
  const key = Object.keys(states.updateBranch)[0] as string;
  at(5);
  requests.confirm(states.updateBranch, key);
  expect(requests.sync([bare], 5).size).toBe(0);
  expect(requests.sync([bare], 6).size).toBe(1);
});

test('an expired request is dropped with its reason', () => {
  const { states, phases, requests } = tracker();
  requests.sync([updating('queued')], 1);
  requests.sync([updating('expired')], 2);
  expect(states.updateBranch).toEqual({});
  expect(phases).toEqual(['queued', 'expired']);
});

test('the page has no locked entry outside the pop-up', () => {
  expect(tracker().requests.requestedCell(true)).toBeNull();
});
