/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import { createFeedbackStore } from './feedback';

// A bulk run says what it did in one line, so its rows stay quiet unless they
// fail (#6190).

function setup() {
  const store = createFeedbackStore();
  const said: string[] = [];
  store.onAnnounce((message) => said.push(message));
  store.quietly(() =>
    store.start({
      actionKey: 'update-branch:a',
      ref: { key: 'a', repo: 'o/r', number: 1 },
      label: 'Update branch',
      kind: 'update-branch',
      phase: 'queued',
      inline: 'Requested',
      message: 'Requested.',
    }),
  );
  return { store, said };
}

describe('a hushed action', () => {
  test('raises and says nothing when it works', () => {
    const { store, said } = setup();
    store.update('update-branch:a', { toast: true, announce: 'Requested.' });
    store.update('update-branch:a', {
      phase: 'done',
      toast: true,
      announce: 'Branch updated.',
    });
    expect(store.toasts()).toEqual([]);
    expect(said).toEqual([]);
  });

  test('still raises and says its failure', () => {
    const { store, said } = setup();
    store.update('update-branch:a', {
      phase: 'failed',
      message: 'Conflicts.',
      toast: true,
      announce: 'Conflicts.',
    });
    expect(store.toasts().map((t) => t.kind)).toEqual(['error']);
    expect(said).toHaveLength(1);
  });
});
