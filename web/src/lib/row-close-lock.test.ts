import { expect, test } from 'bun:test';
import { rowCloseLock } from './row-close-lock';

const locked = { phase: 'locked', reason: 'No permission' };
const close = { action: 'close', primary: true } as never;
const armed = { action: 'cancel_auto_merge' } as never;

test('says why a refused Close is locked, unless its button already does', () => {
  expect(rowCloseLock({}, undefined)).toBeNull();
  expect(rowCloseLock({}, { phase: 'idle' })).toBeNull();
  expect(rowCloseLock({}, locked)).toEqual({ reason: 'No permission' });
  expect(rowCloseLock({ allowedActions: [close] }, locked)).toBeNull();
  expect(rowCloseLock({ allowedActions: [close, armed] }, locked)).toEqual({
    reason: 'No permission',
  });
});
