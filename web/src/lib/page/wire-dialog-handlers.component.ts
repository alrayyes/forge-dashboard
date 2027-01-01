import { beforeEach, expect, test, vi } from 'vitest';
import * as actions from '#lib/features/actions/index.js';
import * as focus from '#lib/page/focus-board-after-close.js';
import { wireActionRefusal, wireDialogHandlers } from './wire-dialog-handlers';

// What the page does when the details dialog is left and when an action is
// refused: the order of the close steps, what is read when used, and the order
// the two abort listeners end things in. Moved out of Dashboard.svelte's
// startDashboard (#6994).

vi.mock('#lib/page/focus-board-after-close.js', () => ({
  focusBoardAfterClose: vi.fn(),
}));
vi.mock('#lib/features/actions/index.js', async (importOriginal) => {
  const real =
    await importOriginal<typeof import('#lib/features/actions/index.js')>();
  return { ...real, createActionRefusal: vi.fn(() => 'refusal') };
});

function handlers(
  opts: { armed?: boolean; escapes?: boolean; key?: string | null } = {},
) {
  const log: string[] = [];
  const arm = {
    disarm: (reason: string) => {
      log.push(`disarm:${reason}`);
      return opts.armed ?? false;
    },
  };
  let armRead = 0;
  const wired = wireDialogHandlers({
    following: {
      escape: () => {
        log.push('escape');
        return opts.escapes ?? false;
      },
      closed: () => log.push('closed'),
    },
    boardDialog: {
      closed: () => {
        log.push('boardClosed');
        return opts.key === undefined ? null : opts.key;
      },
    },
    reruns: { close: (key: string) => log.push(`rerun:${key}`) },
    confirmArm: () => {
      armRead += 1;
      return arm as never;
    },
    renderPRBoard: () => log.push('render'),
  });
  return { wired, log, armReads: () => armRead };
}

beforeEach(() => {
  vi.mocked(focus.focusBoardAfterClose).mockClear();
});

test('nothing reads the confirm step until a handler runs', () => {
  const { wired, armReads } = handlers();
  expect(armReads()).toBe(0);
  wired.escapeDetails();
  expect(armReads()).toBe(1);
});

test('Escape ends an armed confirm first and leaves the dialog for the next one', () => {
  const armed = handlers({ armed: true, escapes: true });
  expect(armed.wired.escapeDetails()).toBe(true);
  expect(armed.log).toEqual(['disarm:escape']);

  const idle = handlers({ armed: false, escapes: true });
  expect(idle.wired.escapeDetails()).toBe(true);
  expect(idle.log).toEqual(['disarm:escape', 'escape']);

  const none = handlers({ armed: false, escapes: false });
  expect(none.wired.escapeDetails()).toBe(false);
});

test('closing runs following, the board dialog, the reruns, the confirm and the focus in that order', () => {
  const { wired, log } = handlers({ armed: true, key: 'k1' });
  vi.mocked(focus.focusBoardAfterClose).mockImplementation(() => {
    log.push('focus');
  });
  wired.detailsClosed();
  expect(log).toEqual([
    'closed',
    'boardClosed',
    'rerun:k1',
    'disarm:dropped',
    'render',
    'focus',
  ]);
});

test('closing a dialog with no key leaves the reruns, and an unarmed confirm leaves the board', () => {
  const { wired, log } = handlers({ armed: false, key: null });
  wired.detailsClosed();
  expect(log).toEqual(['closed', 'boardClosed', 'disarm:dropped']);
  expect(focus.focusBoardAfterClose).toHaveBeenCalledTimes(1);
});

function refusal() {
  const log: string[] = [];
  const leaving = new AbortController();
  const state: { listeners: Array<() => void>; released: boolean } = {
    listeners: [],
    released: false,
  };
  const keepFocusAcross = vi.fn((draw: () => void) => draw());
  const mergeState: Record<string, unknown> = {};
  const page = {
    leaving,
    feedback: {
      subscribe: (fn: () => void) => {
        log.push('subscribe');
        state.listeners.push(fn);
        return () => log.push('unsubscribe');
      },
    },
    feedbackUI: { destroy: () => log.push('destroy') },
    failAction: vi.fn(),
    locks: {
      releaseDismissedPermissionLocks: () => state.released,
      rateLimitedReason: vi.fn(() => 'reason'),
    },
    mergeState,
    boardDialog: {
      refresh: () => log.push('dialogRefresh'),
      closeOf: (key: string) => log.push(`closeOf:${key}`),
    },
    reads: {
      refreshNow: () => {
        log.push('refreshNow');
        return Promise.resolve();
      },
    },
    keepFocusAcross,
    renderPRBoard: () => log.push('render'),
  };
  const result = wireActionRefusal(page as never);
  const arg = vi
    .mocked(actions.createActionRefusal)
    .mock.calls.at(-1)?.[0] as never as Parameters<
    typeof actions.createActionRefusal
  >[0];
  return { result, log, state, page, arg, leaving };
}

test('leaving ends the feedback and then the locks subscription, in that order', () => {
  const { log, leaving } = refusal();
  expect(log).toEqual(['subscribe']);
  leaving.abort();
  expect(log).toEqual(['subscribe', 'destroy', 'unsubscribe']);
});

test('a feedback change redraws the board when a lock was released, else refreshes the dialog', () => {
  const { log, state } = refusal();
  state.released = true;
  state.listeners[0]();
  state.released = false;
  state.listeners[0]();
  expect(log).toEqual(['subscribe', 'render', 'dialogRefresh']);
});

test("the refusal is what createActionRefusal returns, handed the page's own feedback and failAction", () => {
  const { result, arg, page } = refusal();
  expect(result).toBe('refusal');
  expect(arg.feedback).toBe(page.feedback);
  expect(arg.failAction).toBe(page.failAction);
});

test('the refusal settles into the merge state, closes the dialog, refreshes and redraws keeping focus', () => {
  const { arg, log, page } = refusal();
  arg.settle('k', { phase: 'merged' } as never);
  expect(page.mergeState.k).toEqual({ phase: 'merged' });
  arg.closeDialogOf('k');
  void arg.refresh();
  arg.redraw();
  expect(page.keepFocusAcross).toHaveBeenCalledTimes(1);
  expect(log).toEqual(['subscribe', 'closeOf:k', 'refreshNow', 'render']);
  expect(arg.rateLimitedReason('f', undefined, 'rest')).toBe('reason');
  expect(page.locks.rateLimitedReason).toHaveBeenCalledWith(
    'f',
    undefined,
    'rest',
  );
});
