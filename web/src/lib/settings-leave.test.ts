import { afterEach, describe, expect, test } from 'bun:test';
import {
  allowLeaving,
  decideLeave,
  leaveAllowed,
  resetLeave,
  shouldAskBeforeLeaving,
} from './settings-leave';

afterEach(resetLeave);

const here = '/settings.html';

test('nothing unsaved never asks', () => {
  expect(
    shouldAskBeforeLeaving({
      unsaved: false,
      type: 'link',
      from: here,
      to: '/',
    }),
  ).toBe(false);
  expect(
    shouldAskBeforeLeaving({
      unsaved: false,
      type: 'leave',
      from: here,
      to: null,
    }),
  ).toBe(false);
});

test('leaving the page, or following a link to another page, asks', () => {
  expect(
    shouldAskBeforeLeaving({
      unsaved: true,
      type: 'leave',
      from: here,
      to: null,
    }),
  ).toBe(true);
  expect(
    shouldAskBeforeLeaving({
      unsaved: true,
      type: 'link',
      from: here,
      to: '/',
    }),
  ).toBe(true);
  expect(
    shouldAskBeforeLeaving({
      unsaved: true,
      type: 'popstate',
      from: here,
      to: '/',
    }),
  ).toBe(true);
});

test('switching Settings group on the same page does not ask', () => {
  expect(
    shouldAskBeforeLeaving({
      unsaved: true,
      type: 'link',
      from: here,
      to: here,
    }),
  ).toBe(false);
});

test('a leave the page chose, after its own warning, does not ask again', () => {
  allowLeaving();
  expect(leaveAllowed()).toBe(true);
  expect(
    shouldAskBeforeLeaving({
      unsaved: true,
      type: 'leave',
      from: here,
      to: null,
    }),
  ).toBe(false);
});

describe('decideLeave', () => {
  const leave = {
    type: 'leave',
    willUnload: true,
    from: here,
    to: null,
  };
  const never = () => {
    throw new Error('asked');
  };

  test('cancels an unload with edits unsaved, so the browser asks', () => {
    expect(
      decideLeave({ unsavedIds: ['connections'], nav: leave, confirm: never }),
    ).toBe('cancel');
  });

  test('lets an unload go when nothing is unsaved', () => {
    expect(decideLeave({ unsavedIds: [], nav: leave, confirm: never })).toBe(
      'go',
    );
  });

  test('asks on a link to another page and follows the answer', () => {
    const nav = { type: 'link', willUnload: false, from: here, to: '/' };
    expect(
      decideLeave({ unsavedIds: ['behaviour'], nav, confirm: () => false }),
    ).toBe('cancel');
    expect(
      decideLeave({ unsavedIds: ['behaviour'], nav, confirm: () => true }),
    ).toBe('go');
  });

  test('a leave the page chose does not ask', () => {
    allowLeaving();
    expect(
      decideLeave({ unsavedIds: ['connections'], nav: leave, confirm: never }),
    ).toBe('go');
  });

  test('a chosen leave that did not unload is spent, so the next one asks', () => {
    allowLeaving();
    const link = { type: 'link', willUnload: false, from: here, to: '/' };
    expect(
      decideLeave({
        unsavedIds: ['connections'],
        nav: link,
        confirm: () => false,
      }),
    ).toBe('cancel');
    expect(leaveAllowed()).toBe(false);
    expect(
      decideLeave({ unsavedIds: ['connections'], nav: leave, confirm: never }),
    ).toBe('cancel');
  });
});
