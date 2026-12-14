import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { prKey } from '#lib/data/pull-key.js';
import type { PullRequestItem } from '#lib/data/wire.js';
import { createConfirmStep } from './confirm-step.js';

const item = { forge: 'f', repo: 'o/n', number: 7 } as PullRequestItem;
const key = prKey(item);

function setUp() {
  const states = { merge: {}, close: {}, recreate: {} } as Parameters<
    typeof createConfirmStep
  >[0]['states'];
  const page = {
    states,
    render: vi.fn(),
    announce: vi.fn(),
    scope: () => '',
    signal: new AbortController().signal,
  };
  return { page, step: createConfirmStep(page) };
}

function group(step: ReturnType<typeof setUp>['step'], onConfirm = vi.fn()) {
  const wrap = document.createElement('div');
  const confirm = document.createElement('button');
  step.confirmGroup('close', item, wrap, confirm, onConfirm);
  document.body.append(wrap);
  return {
    wrap,
    confirm,
    cancel: wrap.querySelector('button.cancel') as Element,
  };
}

const click = (on: Element, detail = 1) =>
  on.dispatchEvent(new MouseEvent('click', { bubbles: true, detail }));

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  vi.runAllTimers();
  vi.useRealTimers();
  document.body.replaceChildren();
});

test('arming says what is waiting for a second click', () => {
  const { page, step } = setUp();
  step.armConfirm('merge', item);

  expect(Object.values(page.states.merge)).toEqual([{ phase: 'confirming' }]);
  expect(page.announce).toHaveBeenCalledWith(
    'Confirm merge of #7? Press Confirm or Cancel.',
  );
});

test('arming a merge names the button the method puts there', () => {
  const { page, step } = setUp();
  step.armConfirm('merge', { ...item, mergeMethod: 'squash' });

  expect(page.announce).toHaveBeenCalledWith(
    'Confirm merge of #7? Press Squash and merge or Cancel.',
  );
});

test('the merge method does not rename the button that closes', () => {
  const { page, step } = setUp();
  step.armConfirm('close', { ...item, mergeMethod: 'squash' });

  expect(page.announce).toHaveBeenCalledWith(
    'Confirm close of #7? Press Confirm or Cancel.',
  );
});

test('arming a merge keeps the head the page showed', () => {
  const { page, step } = setUp();
  step.armConfirm('merge', { ...item, headSha: 'abc123' });

  expect(page.states.merge[key]?.headSha).toBe('abc123');
});

test('a merge left alone is cancelled, said and drawn', () => {
  const { page, step } = setUp();
  step.armConfirm('merge', item);
  vi.advanceTimersByTime(8000);

  expect(page.states.merge).toEqual({});
  expect(page.render).toHaveBeenCalledOnce();
  expect(page.announce).toHaveBeenLastCalledWith(
    'Merge confirmation cancelled',
  );
});

test('Confirm acts once and keeps the state for the action', () => {
  const { page, step } = setUp();
  step.armConfirm('close', item);
  const onConfirm = vi.fn();
  const { confirm } = group(step, onConfirm);
  vi.advanceTimersByTime(500);
  click(confirm);

  expect(onConfirm).toHaveBeenCalledOnce();
  expect(Object.keys(page.states.close)).toHaveLength(1);
  expect(page.render).not.toHaveBeenCalled();
});

test('the tail of a double-click neither confirms nor cancels', () => {
  const { page, step } = setUp();
  step.armConfirm('close', item);
  const onConfirm = vi.fn();
  const { confirm, cancel } = group(step, onConfirm);
  click(confirm, 2);
  click(cancel, 2);

  expect(onConfirm).not.toHaveBeenCalled();
  expect(step.confirmArm.armedKey()).not.toBeNull();
  expect(Object.keys(page.states.close)).toHaveLength(1);
});

test('a row that leaves the list takes its armed step with it', async () => {
  const { page, step } = setUp();
  const rows = document.createElement('div');
  const row = document.createElement('div');
  row.className = 'row';
  row.dataset.prKey = key;
  rows.append(row);
  document.body.append(rows);
  step.dropWithItsRow(rows);
  step.armConfirm('close', item);
  rows.append(document.createElement('span'));
  await Promise.resolve();
  expect(step.confirmArm.armedKey()).not.toBeNull();

  row.remove();
  await Promise.resolve();

  expect(step.confirmArm.armedKey()).toBeNull();
  expect(page.states.close).toEqual({});
  expect(page.render).toHaveBeenCalledOnce();
});
