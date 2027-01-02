import { describe, expect, it, vi } from 'vitest';
import { dashboardReadFailureMessage } from '../../data/dashboard-read-error.js';
import { createReadFailed } from './read-failed.js';

function setup(step: { restart: boolean; gaveUp: boolean }) {
  const calls: string[] = [];
  const err = new Error('boom');
  const retry = vi.fn();
  const readFailed = vi.fn(() => {
    calls.push('updating');
    return step;
  });
  const showError = vi.fn(() => calls.push('showError'));
  let current = { readFailed };
  const onRead = createReadFailed({
    settleFirstRefresh: () => calls.push('settle'),
    checkServiceStatus: () => {
      calls.push('status');
    },
    updating: () => current,
    showError,
  });
  return {
    calls,
    err,
    retry,
    readFailed,
    showError,
    onRead,
    swap: (next: typeof current) => (current = next),
  };
}

describe('createReadFailed', () => {
  it('settles, asks the banner, then checks status, and shows the error for a real failure', () => {
    const s = setup({ restart: false, gaveUp: false });
    s.onRead(s.err, false, s.retry);
    expect(s.calls).toEqual(['settle', 'updating', 'status', 'showError']);
    expect(s.readFailed).toHaveBeenCalledWith(s.err, false, s.retry);
    expect(s.showError).toHaveBeenCalledWith(
      dashboardReadFailureMessage(s.err, false),
      s.retry,
    );
  });

  it('stays quiet while a restart is the likely cause', () => {
    const s = setup({ restart: true, gaveUp: false });
    s.onRead(s.err, true, s.retry);
    expect(s.calls).toEqual(['settle', 'updating', 'status']);
    expect(s.showError).not.toHaveBeenCalled();
  });

  it('shows the error once the banner gives up on a restart', () => {
    const s = setup({ restart: true, gaveUp: true });
    s.onRead(s.err, true, s.retry);
    expect(s.showError).toHaveBeenCalledWith(
      dashboardReadFailureMessage(s.err, true),
      s.retry,
    );
  });

  it('reads the banner when the read fails, not when it is built', () => {
    const s = setup({ restart: false, gaveUp: false });
    const later = vi.fn(() => ({ restart: true, gaveUp: false }));
    s.swap({ readFailed: later });
    s.onRead(s.err, false, s.retry);
    expect(later).toHaveBeenCalledOnce();
    expect(s.readFailed).not.toHaveBeenCalled();
    expect(s.showError).not.toHaveBeenCalled();
  });
});
