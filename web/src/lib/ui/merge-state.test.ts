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

describe('mergeParts with a behind chip (#4578)', () => {
  const behind = {
    label: 'Behind main',
    text: 'Behind main. Bring it up to date to unlock Merge.',
    id: 'status-area-1',
  };

  test('draws the chip with its explanation as hidden text', () => {
    expect(mergeParts(facts({ behind }))).toEqual({
      pill: { status: 'behind', label: 'Behind main', earlier: '' },
      hidden: { text: behind.text, id: behind.id },
    });
  });

  test('carries the earlier-answer words while the forge cannot be asked', () => {
    const earlier = 'earlier answer from 10m ago';
    expect(mergeParts(facts({ behind, earlier }))?.pill?.earlier).toBe(earlier);
  });

  test('carries the Update branch offer to draw beside the chip (#7280)', () => {
    const update = { kind: 'open' as const, press: () => {} };
    expect(mergeParts(facts({ behind: { ...behind, update } }))?.update).toBe(
      update,
    );
  });

  test('an unconfirmed conflict carries its Update beside the pill too', () => {
    const update = { kind: 'open' as const, press: () => {} };
    const parts = mergeParts(
      facts({
        status: 'conflicting',
        conflict: {
          confirmed: false,
          reason: 'Why',
          reasonId: 'why-1',
          update,
        },
      }),
    );
    expect(parts?.pill?.status).toBe('unconfirmed');
    expect(parts?.update).toBe(update);
  });

  test('a stopped auto-merge on a behind branch keeps its Update beside Stopped', () => {
    const update = { kind: 'open' as const, press: () => {} };
    const parts = mergeParts(facts({ stopped: { ...stopped, update } }));
    expect(parts?.pill?.status).toBe('stopped');
    expect(parts?.update).toBe(update);
  });

  test('draws no update beside a chip that has no offer', () => {
    expect(mergeParts(facts({ behind }))?.update).toBeUndefined();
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
