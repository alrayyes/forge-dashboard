/// <reference types="bun" />
import { expect, test } from 'bun:test';
import type { ActionState, PullRequestItem } from '#lib/data/wire.js';
import { createCloseOffer } from './close-offer.js';

const item = {
  forge: 'github',
  repo: 'o/r',
  number: 1,
  allowedActions: [{ action: 'close' }],
} as unknown as PullRequestItem;

const closeWith = (states: Record<string, ActionState>) =>
  createCloseOffer({
    states,
    scope: () => '',
    proactiveLock: () => null,
  } as unknown as Parameters<typeof createCloseOffer>[0]);

test('Close is a button until it is armed', () => {
  expect(closeWith({}).offer(item)?.kind).toBe('open');
});

test('an armed Close offers no second button', () => {
  const close = closeWith({ 'github:o/r#1': { phase: 'confirming' } });
  expect(close.stepShown(item)).toBe(true);
  expect(close.offer(item)).toBeNull();
});

test('the row draws Close only when the server marks it primary', () => {
  expect(closeWith({}).rowOffer(item)).toBeNull();
});

test('Close is offered only when the server lists it', () => {
  const none = { ...item, allowedActions: [{ action: 'merge' }] };
  expect(closeWith({}).offer(none as unknown as PullRequestItem)).toBeNull();
});

test('in the dialog a press closes at once, with no confirm step (#7278)', () => {
  const closed: PullRequestItem[] = [];
  const armed: PullRequestItem[] = [];
  const close = createCloseOffer({
    states: {},
    scope: () => 'details-',
    proactiveLock: () => null,
    arm: (pr: PullRequestItem) => armed.push(pr),
    close: (pr: PullRequestItem) => closed.push(pr),
  } as unknown as Parameters<typeof createCloseOffer>[0]);

  const offer = close.offer(item);
  if (offer?.kind !== 'open') throw new Error('expected an open offer');
  offer.press({} as HTMLButtonElement);

  expect(closed).toEqual([item]);
  expect(armed).toEqual([]);
});

test('on a row a press still arms the confirm step', () => {
  const closed: PullRequestItem[] = [];
  const armed: PullRequestItem[] = [];
  const close = createCloseOffer({
    states: {},
    scope: () => '',
    proactiveLock: () => null,
    arm: (pr: PullRequestItem) => armed.push(pr),
    close: (pr: PullRequestItem) => closed.push(pr),
  } as unknown as Parameters<typeof createCloseOffer>[0]);
  globalThis.document = { getElementById: () => null } as unknown as Document;

  const offer = close.offer(item);
  if (offer?.kind !== 'open') throw new Error('expected an open offer');
  offer.press({} as HTMLButtonElement);

  expect(armed).toEqual([item]);
  expect(closed).toEqual([]);
});
