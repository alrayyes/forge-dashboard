/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import { createFeedbackStore } from './feedback';

// One action, one toast (#6185): a later state rewrites the toast on screen.

const ref = { key: 'github:o/r#1', repo: 'o/r', number: 1 };

function requested() {
  const store = createFeedbackStore();
  store.start({
    actionKey: 'update-branch:1',
    ref,
    label: 'Update branch',
    kind: 'update-branch',
    phase: 'queued',
    inline: 'Branch update requested',
    message: 'Branch update requested.',
  });
  store.update('update-branch:1', { toast: true });
  return store;
}

describe('the toast of one action', () => {
  test('takes the finished message, keeping its id', () => {
    const store = requested();
    const [first] = store.toasts();
    store.update('update-branch:1', {
      phase: 'done',
      message: 'Branch updated.',
      toast: true,
    });
    expect(store.toasts().map((t) => [t.id, t.message])).toEqual([
      [first.id, 'Branch updated.'],
    ]);
  });

  test('gives way to an error toast when the request fails', () => {
    const store = requested();
    store.update('update-branch:1', {
      phase: 'expired',
      message: 'Timed out.',
      toast: true,
    });
    expect(store.toasts().map((t) => [t.kind, t.message])).toEqual([
      ['error', 'Timed out.'],
    ]);
  });

  test('leaves another action’s toast alone', () => {
    const store = requested();
    store.notify({ title: 'Other', message: 'Hello.' });
    store.update('update-branch:1', {
      phase: 'done',
      message: 'Branch updated.',
      toast: true,
    });
    expect(store.toasts().map((t) => t.message)).toEqual([
      'Hello.',
      'Branch updated.',
    ]);
  });
});
