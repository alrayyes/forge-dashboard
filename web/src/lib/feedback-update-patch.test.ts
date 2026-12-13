/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import { createFeedbackStore, type FailureDetails } from './feedback';

// update() changes only what the patch names.

function setup(bot?: { acknowledged: boolean }) {
  const store = createFeedbackStore();
  store.start({
    actionKey: 'rebase:a',
    ref: { key: 'a', repo: 'o/r', number: 1 },
    label: 'Rebase',
    kind: 'update-branch',
    phase: 'queued',
    inline: 'Requested',
    message: 'Requested.',
    bot: bot && { bot: 'Renovate', trigger: 'label', ...bot },
  });
  const entry = () => store.entries()[0];
  return { store, entry };
}

describe('a patch to an entry', () => {
  test('sets every field it names', () => {
    const { store, entry } = setup();
    const details = {
      status: 500,
      action: 'Rebase',
      forge: 'github',
      repo: 'o/r',
    } as FailureDetails;
    store.update('rebase:a', {
      phase: 'failed',
      inline: '',
      message: '',
      canRetry: true,
      retryLabel: 'Again',
      commentUrl: 'https://example.com/c',
      transient: false,
      details,
    });
    expect(entry()).toMatchObject({
      phase: 'failed',
      inline: '',
      message: '',
      canRetry: true,
      retryLabel: 'Again',
      commentUrl: 'https://example.com/c',
      transient: false,
      details,
    });
  });

  test('leaves alone what it does not name', () => {
    const { store, entry } = setup();
    store.update('rebase:a', {});
    expect(entry()).toMatchObject({
      phase: 'queued',
      inline: 'Requested',
      message: 'Requested.',
      canRetry: false,
    });
    expect(entry()).not.toHaveProperty('retryLabel');
    expect(entry()).not.toHaveProperty('toast');
  });

  test('records that the bot acknowledged, only on a bot entry', () => {
    const botRow = setup({ acknowledged: false });
    botRow.store.update('rebase:a', { acknowledged: true });
    expect(botRow.entry().bot).toMatchObject({
      bot: 'Renovate',
      acknowledged: true,
    });

    const plain = setup();
    plain.store.update('rebase:a', { acknowledged: true });
    expect(plain.entry().bot).toBeUndefined();
    expect(plain.entry()).not.toHaveProperty('acknowledged');
  });
});
