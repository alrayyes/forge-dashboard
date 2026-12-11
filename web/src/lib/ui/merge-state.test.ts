import { describe, expect, test } from 'bun:test';
import { type MergeFacts, mergeParts } from './merge-state.js';

const facts = (over: Partial<MergeFacts> = {}): MergeFacts => ({
  status: 'mergeable',
  ci: 'success',
  conflict: {},
  earlier: '',
  ...over,
});

const stopped = { reason: 'Merge refused: no permission.', id: 'why-1' };

describe('mergeParts with a stopped auto-merge (#6482)', () => {
  test('draws Stopped as the one chip, with its reason as text', () => {
    expect(mergeParts(facts({ stopped }))).toEqual({
      pill: { status: 'stopped', label: 'Stopped', earlier: '' },
      where: { text: stopped.reason, id: stopped.id },
    });
  });

  test.each(['checking', 'blocked'])(
    'Stopped takes the place of the %s pill: one chip at most',
    (status) => {
      const parts = mergeParts(facts({ status, ci: 'success', stopped }));
      expect(parts?.pill?.status).toBe('stopped');
    },
  );

  test('a conflict outranks Stopped', () => {
    const parts = mergeParts(facts({ status: 'conflicting', stopped }));
    expect(parts?.pill?.status).toBe('conflicting');
    expect(parts?.where).toBeUndefined();
  });

  test('draws nothing for a row that is not stopped', () => {
    expect(mergeParts(facts())).toBeNull();
  });
});
