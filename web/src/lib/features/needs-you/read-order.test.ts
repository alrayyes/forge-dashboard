/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import { createReadOrder } from './read-order.js';

describe('createReadOrder', () => {
  test('an answer with nothing newer since it was asked is used', () => {
    const current = createReadOrder().asked();
    expect(current()).toBe(true);
  });

  test('a stream message drops the answer to an earlier read', () => {
    const order = createReadOrder();
    const current = order.asked();
    order.streamed();
    expect(current()).toBe(false);
  });

  test('a read asked after a stream message is used', () => {
    const order = createReadOrder();
    order.streamed();
    expect(order.asked()()).toBe(true);
  });

  test('an earlier read that answers after a later one is dropped', () => {
    const order = createReadOrder();
    const first = order.asked();
    const second = order.asked();
    expect([second(), first()]).toEqual([true, false]);
  });

  // Otherwise reads asked faster than they answer would never draw.
  test('an earlier read is used while a later one is still unanswered', () => {
    const order = createReadOrder();
    const first = order.asked();
    const second = order.asked();
    expect([first(), second()]).toEqual([true, true]);
  });
});
