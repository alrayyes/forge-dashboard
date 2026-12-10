import { afterEach, expect, test } from 'bun:test';
import {
  allowLeaving,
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
