import { describe, expect, test } from 'vitest';
import { DIALOG_ID_SCOPE, domSafeId, prKey } from '../data/pull-key.js';
import { createIdScope } from './id-scope.js';

const pr = { forge: 'f', repo: 'o/r', number: 3 } as never;

describe('createIdScope', () => {
  test('builds ids without a prefix until a build is scoped', () => {
    const scope = createIdScope({ dialogOpen: () => false });
    expect(scope.current()).toBe('');
    expect(scope.statusAreaId(pr)).toBe(`status-area-${domSafeId(prKey(pr))}`);
    expect(scope.waitChipTipId(pr)).toBe(
      `wait-chip-tip-${domSafeId(prKey(pr))}`,
    );
  });

  test('scoped prefixes every id built inside it, then lets go', () => {
    const scope = createIdScope({ dialogOpen: () => false });
    const inside = scope.scoped(() => ({
      now: scope.current(),
      id: scope.statusAreaId(pr),
    }));
    expect(inside.now).toBe(DIALOG_ID_SCOPE);
    expect(inside.id.startsWith(DIALOG_ID_SCOPE)).toBe(true);
    expect(scope.current()).toBe('');
  });

  test('scoped lets go when the build throws', () => {
    const scope = createIdScope({ dialogOpen: () => false });
    expect(() =>
      scope.scoped(() => {
        throw new Error('boom');
      }),
    ).toThrow('boom');
    expect(scope.current()).toBe('');
  });

  test('active follows the dialog, not the build in progress', () => {
    let open = false;
    const scope = createIdScope({ dialogOpen: () => open });
    expect(scope.active()).toBe('');
    open = true;
    expect(scope.active()).toBe(DIALOG_ID_SCOPE);
    expect(scope.current()).toBe('');
  });
});
