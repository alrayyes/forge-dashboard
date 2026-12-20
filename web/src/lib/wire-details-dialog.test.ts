/// <reference types="bun" />
import { afterEach, beforeEach, expect, test } from 'bun:test';
import { prKey } from '#lib/data/pull-key.js';
import type { PullRequestItem } from '#lib/data/wire.js';
import type PullRequestDetailsDialog from '#lib/PullRequestDetailsDialog.svelte';
import {
  type DetailsDialogPage,
  wireDetailsDialog,
} from './wire-details-dialog';

// What the page wires for the details dialog: which factory reads which, and
// that the page's own functions are read when used. Moved out of
// Dashboard.svelte's startDashboard (#6994).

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

const item = {
  forge: 'github',
  repo: 'a/b',
  number: 4,
  updatedAt: '2026-01-01T00:00:00Z',
} as PullRequestItem;

function setup() {
  let dialog: PullRequestDetailsDialog | undefined;
  const calls: string[] = [];
  const page = {
    dialog: () => dialog,
    footerCells: {},
    boardDialog: { chrome: {}, footer: {}, reopen: {} },
    header: {},
    reruns: {
      holdMs: 0,
      pulls: () => [item],
      post: () => Promise.resolve(),
      markSent: (key: string) => calls.push(`sent ${key}`),
      redraw: (key: string) => calls.push(`redraw ${key}`),
      dismissed: () => {},
      announce: (message: string) => calls.push(`announce ${message}`),
    },
    following: { dashboard: {}, locks: {} },
  } as unknown as DetailsDialogPage;
  return {
    page,
    calls,
    setDialog: (next: PullRequestDetailsDialog) => {
      dialog = next;
    },
  };
}

test('the rerun requests are made from the page and mark the row as sent', async () => {
  const { page, calls } = setup();
  const wired = wireDetailsDialog(page);
  await wired.reruns.send(item, true);
  const key = prKey(item);
  expect(calls.slice(0, 2)).toEqual([`sent ${key}`, `redraw ${key}`]);
  expect(wired.reruns.state[key]?.phase).toBe('queued');
  expect(calls).toContain(
    'announce Rerun queued. The new results show after the next refresh.',
  );
});

test('the open dialog is read when a newer snapshot reloads it', () => {
  const { page, setDialog } = setup();
  const wired = wireDetailsDialog(page);
  wired.dialogFollow.opened(item);
  // The dialog is bound after the wiring is made, and the follower sees it.
  let reloads = 0;
  setDialog({
    reload: () => {
      reloads++;
      return Promise.resolve(true);
    },
  } as unknown as PullRequestDetailsDialog);
  wired.dialogFollow.follow({ ...item, updatedAt: '2026-01-02T00:00:00Z' });
  expect(reloads).toBe(1);
  wired.dialogFollow.follow({ ...item, updatedAt: '2026-01-02T00:00:00Z' });
  expect(reloads).toBe(1);
});

test('a snapshot with no dialog bound reloads nothing and does not throw', () => {
  const { page } = setup();
  const wired = wireDetailsDialog(page);
  wired.dialogFollow.opened(item);
  expect(() =>
    wired.dialogFollow.follow({ ...item, updatedAt: '2026-01-02T00:00:00Z' }),
  ).not.toThrow();
});

test('the page listens once for link clicks, from the follower', () => {
  const { page } = setup();
  wireDetailsDialog(page);
  expect(listeners.filter((type) => type === 'click')).toHaveLength(1);
});

test('the footer, the header and the dialog are made from the same page', () => {
  const { page } = setup();
  const wired = wireDetailsDialog(page);
  expect(typeof wired.dialogHeader.detailsStatus).toBe('function');
  expect(typeof wired.dialogHeader.dialogStatus).toBe('function');
  expect(wired.boardDialog.key()).toBeNull();
  expect(typeof wired.following.relatedBand).toBe('function');
  expect(typeof wired.headerParts.destroy).toBe('function');
});
