/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import { retrySaidBefore } from './retry-said';

// Two locked buttons that both read Retry, with one reason, are one button
// drawn twice (#516). The later one is left out.

const retry = () => {};
const locked = (reason: string, withRetry = true) => ({
  kind: 'locked' as const,
  reason,
  retry: withRetry ? retry : undefined,
});

describe('retrySaidBefore', () => {
  test('an earlier locked Retry with the same reason says it', () => {
    expect(retrySaidBefore('Rate limited.', [locked('Rate limited.')])).toBe(
      true,
    );
  });

  test('a different reason is not said', () => {
    expect(retrySaidBefore('Rate limited.', [locked('No permission.')])).toBe(
      false,
    );
  });

  test('a locked one with no Retry does not read Retry, so it says nothing', () => {
    expect(
      retrySaidBefore('Rate limited.', [locked('Rate limited.', false)]),
    ).toBe(false);
  });

  test('an open or described one, or none, says nothing', () => {
    expect(
      retrySaidBefore('Rate limited.', [
        null,
        { kind: 'open' },
        { kind: 'described' },
      ]),
    ).toBe(false);
  });

  test('any one of several is enough', () => {
    expect(retrySaidBefore('B', [null, locked('A'), locked('B')])).toBe(true);
  });
});
