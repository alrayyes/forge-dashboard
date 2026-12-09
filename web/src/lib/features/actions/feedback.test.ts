import { afterEach, describe, expect, test } from 'bun:test';
import { createFeedbackStore } from '#lib/feedback.js';
import { failActionOn, tabStorage } from './feedback.js';

const realWindow = (globalThis as { window?: unknown }).window;
afterEach(() => {
  (globalThis as { window?: unknown }).window = realWindow;
});

const ref = { key: 'k', repo: 'o/r', number: 3 };

describe('the failed line of an action', () => {
  test('keeps the reason inline, toasts and speaks the whole sentence', () => {
    const feedback = createFeedbackStore(() => 1000);
    const spoken: string[] = [];
    feedback.onAnnounce((m) => spoken.push(m));
    feedback.start({
      actionKey: 'merge:k',
      ref,
      label: 'Merge',
      kind: 'merge' as never,
      phase: 'working',
      inline: 'Merging…',
      message: 'Merging',
    });
    const details = { status: 500 } as never;
    failActionOn(
      feedback,
      'merge:k',
      'merge',
      'Forbidden',
      true,
      true,
      details,
    );
    const entry = feedback.entries().find((e) => e.actionKey === 'merge:k');
    expect(entry).toMatchObject({
      phase: 'failed',
      inline: 'Forbidden',
      message: "Couldn't merge: Forbidden",
      canRetry: true,
      transient: true,
      details,
    });
    expect(feedback.toasts()[0]?.kind).toBe('error');
    expect(spoken).toContain("o/r#3: Couldn't merge: Forbidden");
  });

  test('a failure is not transient unless said so', () => {
    const feedback = createFeedbackStore(() => 1000);
    feedback.start({
      actionKey: 'merge:k',
      ref,
      label: 'Merge',
      kind: 'merge' as never,
      phase: 'working',
      inline: 'Merging…',
      message: 'Merging',
    });
    failActionOn(feedback, 'merge:k', 'merge', 'No', false);
    expect(feedback.entries()[0]?.transient).toBeFalsy();
    expect(feedback.entries()[0]?.canRetry).toBe(false);
  });
});

describe('the tab storage', () => {
  test('is the window sessionStorage', () => {
    const sessionStorage = {} as Storage;
    (globalThis as { window?: unknown }).window = { sessionStorage };
    expect(tabStorage()).toBe(sessionStorage);
  });

  test('is undefined when the browser blocks it', () => {
    (globalThis as { window?: unknown }).window = {
      get sessionStorage(): Storage {
        throw new Error('blocked');
      },
    };
    expect(tabStorage()).toBeUndefined();
  });
});
