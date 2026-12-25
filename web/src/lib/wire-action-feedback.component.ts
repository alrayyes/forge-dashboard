import { flushSync } from 'svelte';
import { afterEach, expect, test, vi } from 'vitest';
import { UPDATING_LOCK } from '#lib/features/forge-health/index.js';
import {
  type ActionFeedbackPage,
  wireActionFeedback,
} from './wire-action-feedback';

// What the page wires for the feedback its actions leave and the locks that
// keep a row's actions off: that each input the page makes later, or keeps as
// its own state, is read when it is used and not when the wiring is made, and
// that the failure line, the toast and the locks reach the right input. Moved
// out of Dashboard.svelte's startDashboard (#6994).

const NOW = Date.parse('2026-10-22T12:00:00Z');
const ref = { key: 'github:a/b#1', repo: 'a/b', number: 1 };

function setup() {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  sessionStorage.clear();
  document.body.innerHTML =
    '<p id="feedback-live"></p><ul id="feedback-toasts"></ul>' +
    `<div id="pr-rows"><div class="row" data-pr-key="${ref.key}">` +
    '<div class="status-cell"><div class="wait-slot"></div></div></div></div>';
  const s = {
    scope: 'one-',
    dialog: { key: (): string | null => null },
    liveEl: null as HTMLElement | null,
    reruns: { rerunLines: (_key: string): HTMLElement[] => [] },
    reveals: [] as string[],
    errors: [] as string[],
    refreshes: [] as string[],
    refreshFails: null as Error | null,
  };
  const page = {
    dashboard: { forges: [] as unknown[], pulls: [] as unknown[] },
    ids: { current: () => s.scope },
    feed: { nextPollAt: NOW + 5000 },
    updating: { on: false },
    reads: {
      refreshNow: () => {
        s.refreshes.push('one');
        return s.refreshFails
          ? Promise.reject(s.refreshFails)
          : Promise.resolve();
      },
    },
    showError: (message: string) => {
      s.errors.push(`one ${message}`);
    },
    boardDialog: () => s.dialog,
    liveElement: () => s.liveEl,
    reruns: () => s.reruns,
    revealRow: (key: string) => {
      s.reveals.push(`one ${key}`);
      return { kind: 'unavailable' } as const;
    },
  };
  const wired = wireActionFeedback(page as unknown as ActionFeedbackPage);
  return { s, page, wired };
}

const failRow = (wired: ReturnType<typeof setup>['wired'], action = 'k') => {
  wired.feedback.start({
    actionKey: action,
    ref,
    label: 'Merge',
    phase: 'working',
    inline: 'Merging',
    message: 'Merging',
  });
  wired.failAction(action, 'merge', 'denied', false);
};

afterEach(() => {
  vi.useRealTimers();
  document.body.replaceChildren();
});

test('speaks in the page region, then in the dialog once one is open', () => {
  const { s, wired } = setup();
  const page = document.getElementById('feedback-live') as HTMLElement;
  wired.feedback.announce('first');
  vi.advanceTimersByTime(40);
  expect(page.textContent).toBe('first');

  // The dialog, and the element it speaks through, come after the wiring.
  const mine = document.createElement('div');
  s.dialog = { key: () => 'dlg' };
  s.liveEl = mine;
  wired.feedback.announce('second');
  vi.advanceTimersByTime(40);
  expect(mine.textContent).toBe('second');
  expect(page.textContent).toBe('first');

  // A later element is the one spoken through, and a closed dialog gives the
  // region back.
  const later = document.createElement('div');
  s.liveEl = later;
  wired.feedback.announce('third');
  vi.advanceTimersByTime(40);
  expect(later.textContent).toBe('third');
  s.dialog = { key: () => null };
  wired.feedback.announce('fourth');
  vi.advanceTimersByTime(40);
  expect(page.textContent).toBe('fourth');
  expect(later.textContent).toBe('third');
});

test('the countdown reads the poll time when it ticks', () => {
  const { page, wired } = setup();
  const count = document.createElement('span');
  count.className = 'feedback-countdown';
  document.body.append(count);
  wired.feedbackUI.tick();
  expect(count.textContent).toBe('Next refresh in 5s');
  page.feed.nextPollAt = NOW + 42_000;
  wired.feedbackUI.tick();
  expect(count.textContent).toBe('Next refresh in 42s');
});

test('a row draws the lines the reruns hold when it is decorated', () => {
  const { s, wired } = setup();
  const row = document.querySelector('.row') as HTMLElement;
  const line = document.createElement('p');
  line.className = 'rerun-line';
  s.reruns = { rerunLines: (key) => (key === ref.key ? [line] : []) };
  wired.feedbackUI.decorateRow(row, ref.key);
  expect(row.querySelector('.rerun-line')).toBe(line);
});

test('a failed automatic update is retried from its row', () => {
  const { page, wired } = setup();
  page.dashboard.pulls = [
    {
      forge: 'github',
      repo: 'a/b',
      number: 1,
      autoUpdate: {
        enabled: true,
        failure: { reason: 'No.', failedAt: '2026-10-22T11:00:00Z' },
      },
    },
  ];
  const sent = vi
    .spyOn(window, 'fetch')
    .mockResolvedValue(new Response(null, { status: 202 }));
  const row = document.querySelector('.row') as HTMLElement;
  wired.feedbackUI.decorateRow(row, ref.key);
  row.querySelector<HTMLButtonElement>('.row-feedback-retry')?.click();
  expect(row.querySelector('.row-feedback-retry')?.textContent).toBe(
    'Retrying…',
  );
  expect(sent.mock.calls[0]?.[0]).toBe(
    '/api/v1/pull-requests/auto-update/retry',
  );
  sent.mockRestore();
});

test('Show row asks the row reveal the page has now', () => {
  const { s, page, wired } = setup();
  failRow(wired);
  page.revealRow = (key) => {
    s.reveals.push(`two ${key}`);
    return { kind: 'unavailable' };
  };
  const show = [...document.querySelectorAll('button')].find(
    (b) => b.textContent === 'Show row',
  );
  show?.click();
  expect(s.reveals).toEqual([`two ${ref.key}`]);
});

test('Check again reads the row with the read and the error the page has now', async () => {
  const { s, page, wired } = setup();
  wired.feedback.start({
    actionKey: 'm',
    ref,
    label: 'Merge',
    kind: 'merge',
    phase: 'working',
    inline: 'Merging',
    message: 'Merging',
  });
  vi.advanceTimersByTime(121_000);
  wired.feedbackUI.tick();
  const check = [...document.querySelectorAll('button')].find((b) =>
    b.textContent?.startsWith('Check again'),
  );
  expect(check).toBeDefined();
  page.reads = {
    refreshNow: () => {
      s.refreshes.push('two');
      return Promise.reject(new Error('down'));
    },
  };
  page.showError = (message) => {
    s.errors.push(`two ${message}`);
  };
  check?.click();
  await vi.advanceTimersByTimeAsync(0);
  expect(s.refreshes).toEqual(['two']);
  expect(s.errors).toEqual(['two Could not refresh: down']);
});

test('a transient failure that clears reads the row with the read the page has now', () => {
  const { s, page, wired } = setup();
  wired.feedback.start({
    actionKey: 't',
    ref,
    label: 'Merge',
    phase: 'working',
    inline: 'Merging',
    message: 'Merging',
  });
  wired.failAction('t', 'merge', 'no answer', true, true);
  page.reads = {
    refreshNow: () => {
      s.refreshes.push('two');
      return Promise.resolve();
    },
  };
  vi.advanceTimersByTime(11_000);
  expect(s.refreshes).toEqual(['two']);
  expect(s.errors).toEqual([]);
});

test('a locked button is described by the scope the page has now', () => {
  const { s, wired } = setup();
  s.scope = '';
  const onRow = wired.locks.lockedActionButton('Merge', 'no merge');
  flushSync();
  expect(onRow.querySelector('.info-button')).not.toBeNull();
  // The dialog's footer prints the reason instead of hiding it behind one.
  s.scope = 'dlg-';
  const inDialog = wired.locks.lockedActionButton('Merge', 'no merge');
  expect(inDialog.querySelector('.row-action-note')).not.toBeNull();
  expect(inDialog.querySelector('.info-button')).toBeNull();
});

test('actions are locked while the dashboard updates, and the forge says so', () => {
  const { page, wired } = setup();
  const row = { forge: 'github' } as Parameters<
    typeof wired.locks.proactiveActionLockReason
  >[0];
  expect(wired.locks.proactiveActionLockReason(row)).toBeNull();
  page.updating.on = true;
  expect(wired.locks.proactiveActionLockReason(row)).toBe(UPDATING_LOCK);
  page.updating.on = false;
  // The forges the store holds now, not the ones it held at the wiring.
  page.dashboard.forges = [{ forge: 'github', reachable: false }];
  expect(wired.locks.proactiveActionLockReason(row)?.code).not.toBeUndefined();
});

test('a permission lock stands while its failure line is on screen', () => {
  const { wired } = setup();
  const map = wired.locks.lockableMap();
  map.merge = { phase: 'locked', code: 'permission', fkey: 'k' } as never;
  expect(wired.locks.releaseDismissedPermissionLocks()).toBe(true);
  map.merge = { phase: 'locked', code: 'permission', fkey: 'k' } as never;
  failRow(wired, 'k');
  expect(wired.locks.releaseDismissedPermissionLocks()).toBe(false);
  expect(Object.keys(map)).toEqual(['merge']);
});

test('Retry on a locked action reads with the read and the error the page has now', async () => {
  const { s, page, wired } = setup();
  page.reads = {
    refreshNow: () => {
      s.refreshes.push('two');
      return Promise.reject(new Error('gone'));
    },
  };
  page.showError = (message) => {
    s.errors.push(`two ${message}`);
  };
  wired.locks.retryLockedAction();
  await vi.advanceTimersByTimeAsync(0);
  expect(s.refreshes).toEqual(['two']);
  expect(s.errors).toEqual(['two Could not refresh: gone']);
});
