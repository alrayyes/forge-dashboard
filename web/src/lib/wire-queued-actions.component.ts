import { afterEach, expect, test } from 'vitest';
import type { PullRequestItem, QueuedActionItem } from '#lib/data/wire.js';
import {
  type QueuedActionsPage,
  wireQueuedActions,
} from './wire-queued-actions';

// What the page wires for an action queued for the rate limit's reset: the one
// cancel state, and that the page's own functions are read when used. Moved out
// of Dashboard.svelte's startDashboard (#6994).

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

const queued = {
  id: 'q1',
  action: 'update_branch',
  status: 'queued',
  runAt: '2026-01-01T00:00:00Z',
  fullName: 'a/b',
  number: 4,
} as unknown as QueuedActionItem;

const item = {
  forge: 'github',
  repo: 'a/b',
  number: 4,
  behind: true,
  allowedActions: [{ action: 'update_branch' }],
  queued,
} as unknown as PullRequestItem;

function setup() {
  const s = {
    lock: null as unknown,
    open: false,
    answers: [] as number[],
  };
  const calls: string[] = [];
  const page = {
    feedback: {
      announce: (text: string) => calls.push(`announce ${text}`),
      notify: (n: { announce?: string }) => calls.push(`notify ${n.announce}`),
    },
    redraw: () => calls.push('redraw'),
    lock: () => s.lock,
    actionsOpen: () => s.open,
    showError: (text: string) => calls.push(`error ${text}`),
    refresh: (keepFocus?: boolean) => {
      calls.push(`refresh ${keepFocus}`);
      return Promise.resolve();
    },
    button: () => {
      calls.push('button');
      return {} as HTMLButtonElement;
    },
  } as unknown as QueuedActionsPage;
  return { s, calls, page };
}

const bare = { ...item, queued: undefined } as unknown as PullRequestItem;

test('the offer and the chip share one cancel state', async () => {
  const { page, calls } = setup();
  globalThis.fetch = (() =>
    Promise.resolve({ ok: true, status: 204 })) as unknown as typeof fetch;
  const wired = wireQueuedActions(page);
  expect(wired.queuedCancel.live(queued)).toBe(queued);
  await wired.queuedCancel.run('q1');
  expect(calls.filter((c) => c === 'redraw')).toHaveLength(2);
  expect(wired.queuedCancel.live(queued)).toBeNull();
  expect(wired.queuedWaitChip(item)).toBeNull();
  wired.queuedCancel.settle([]);
  expect(wired.queuedCancel.live(queued)).toBe(queued);
});

test('the lock and the open host are read when an offer is made', () => {
  const { s, page } = setup();
  const wired = wireQueuedActions(page);
  expect(wired.queueOffer(bare)).toBeNull();
  s.lock = { code: 'rate_limited', resetsAt: '2026-01-01T00:00:00Z' };
  expect(wired.queueOffer(bare)).toBeNull();
  s.open = true;
  expect(wired.queueOffer(bare)?.label).toMatch(/^Queue update for/);
  s.open = false;
  expect(wired.queueOffer(bare)).toBeNull();
});

test('the queue cell draws with the page button, read when used', () => {
  const { s, page, calls } = setup();
  const wired = wireQueuedActions(page);
  expect(wired.queueActionCell(bare)).toBeNull();
  s.lock = { code: 'rate_limited', resetsAt: '2026-01-01T00:00:00Z' };
  s.open = true;
  expect(wired.queueActionCell(bare)).not.toBeNull();
  expect(calls).toContain('button');
});

test('a queued request says its outcome and refreshes through the page', async () => {
  const { s, page, calls } = setup();
  const wired = wireQueuedActions(page);
  s.lock = { code: 'rate_limited', resetsAt: '2026-01-01T00:00:00Z' };
  s.open = true;
  globalThis.fetch = (() =>
    Promise.resolve({
      status: 201,
      json: () => Promise.resolve(queued),
    })) as unknown as typeof fetch;
  const offer = wired.queueOffer(bare);
  expect(await offer?.send()).toBe(true);
  expect(calls.some((c) => c.startsWith('announce '))).toBe(true);
  expect(calls).toContain('refresh true');
  globalThis.fetch = (() =>
    Promise.reject(new Error('down'))) as unknown as typeof fetch;
  expect(await offer?.send()).toBe(false);
  expect(calls.some((c) => c.startsWith("error Couldn't queue"))).toBe(true);
});

test('an outcome that arrives after the page loaded is notified once', () => {
  const { page, calls } = setup();
  const wired = wireQueuedActions(page);
  wired.syncQueuedActions([queued]);
  wired.syncQueuedActions([{ ...queued, status: 'done' } as QueuedActionItem]);
  expect(calls.filter((c) => c.startsWith('notify '))).toHaveLength(1);
});

test('the cancel button asks the server and the chip then goes', async () => {
  const { page, calls } = setup();
  const sent: string[] = [];
  globalThis.fetch = ((url: string, init?: { method?: string }) => {
    sent.push(`${init?.method ?? 'GET'} ${url}`);
    return Promise.resolve({ ok: true, status: 204 });
  }) as unknown as typeof fetch;
  const wired = wireQueuedActions(page);
  const button = wired.queuedCancelButton(item, queued, 'Cancel');
  button.click();
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(sent).toEqual(['DELETE /api/v1/queued-actions/q1']);
  expect(wired.queuedCancel.live(queued)).toBeNull();
  expect(calls.filter((c) => c === 'redraw')).toHaveLength(2);
});
