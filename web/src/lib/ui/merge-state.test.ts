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

// The row's box says why (#8934), so no pill and no long words beside it.
describe('mergeParts with the reason in a box', () => {
  const boxed = (onRow: boolean, error = false) => ({
    ...stopped,
    boxed: { onRow, error },
  });

  test.each(['mergeable', 'blocked'])(
    'draws nothing on a stopped row that is %s',
    (status) => {
      expect(mergeParts(facts({ status, stopped: boxed(true) }))).toBeNull();
    },
  );

  test.each([
    [false, 'stopped'],
    [true, 'stopped error'],
  ])('keeps the pill alone in the pop-up, error %p', (error, status) => {
    expect(mergeParts(facts({ stopped: boxed(false, error) }))).toEqual({
      pill: { status, label: 'Stopped', earlier: '' },
    });
  });

  test('draws nothing for a boxed unconfirmed conflict', () => {
    const conflict = { confirmed: false, boxed: true };

    expect(mergeParts(facts({ status: 'conflicting', conflict }))).toBeNull();
  });
});

describe('mergeParts on a behind branch (#8472)', () => {
  const behind = {
    text: 'Behind main. Bring it up to date to unlock Merge.',
    id: 'status-area-1',
  };

  test('draws no pill, only the explanation as hidden text', () => {
    expect(mergeParts(facts({ behind }))).toEqual({
      hidden: { text: behind.text, id: behind.id },
    });
  });

  test('the hidden words say when they are an earlier answer', () => {
    const earlier = 'From an earlier answer from 5m ago';
    expect(mergeParts(facts({ behind, earlier }))?.hidden?.text).toBe(
      `${behind.text} ${earlier}`,
    );
  });

  test('Stopped outranks it', () => {
    expect(mergeParts(facts({ behind, stopped }))?.pill?.status).toBe(
      'stopped',
    );
  });

  test('a conflict outranks it', () => {
    expect(
      mergeParts(facts({ behind, status: 'conflicting' }))?.pill?.status,
    ).toBe('conflicting');
  });
});

describe('mergeParts with a confirmed conflict (#4655)', () => {
  test('the chip says Conflict and the server words are hidden text', () => {
    const conflictText = { text: 'Merge conflict. Resolve it.', id: 'c-1' };
    expect(
      mergeParts(
        facts({
          status: 'conflicting',
          conflict: { files: ['a.txt'] },
          conflictText,
        }),
      ),
    ).toEqual({
      pill: { status: 'conflicting', label: 'Conflict', earlier: '' },
      where: { text: 'In a.txt' },
      hidden: conflictText,
    });
  });
});
