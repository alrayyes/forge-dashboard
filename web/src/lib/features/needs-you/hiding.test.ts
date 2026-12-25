import { expect, test } from 'bun:test';
import {
  backIn,
  type HideItem,
  hiddenSentence,
  hideNeedsYou,
  isSettled,
  resolveHiding,
  unhideNeedsYou,
} from './hiding.js';

const item = (n: number): HideItem => ({
  kind: 'secretAlert',
  forge: 'github',
  fullName: 'demo-org/widgets',
  id: String(n),
});

function recorder(status = 204) {
  const posted: [string, unknown][] = [];
  const post = async (url: string, init?: RequestInit) => {
    posted.push([url, JSON.parse(String(init?.body))]);
    return new Response(null, { status });
  };
  return { posted, post };
}

test('hiding sends the items, with the days only when there is an end', async () => {
  const { posted, post } = recorder();

  expect(await hideNeedsYou([item(1)], undefined, post)).toBe(true);
  expect(await hideNeedsYou([item(2)], 7, post)).toBe(true);

  expect(posted).toEqual([
    ['/api/v1/needs-you/hide', { items: [item(1)] }],
    ['/api/v1/needs-you/hide', { items: [item(2)], days: 7 }],
  ]);
});

test('restoring sends the items', async () => {
  const { posted, post } = recorder();

  expect(await unhideNeedsYou([item(1)], post)).toBe(true);

  expect(posted).toEqual([['/api/v1/needs-you/unhide', { items: [item(1)] }]]);
});

test('more items than one request may name go in several', async () => {
  const { posted, post } = recorder();
  const items = Array.from({ length: 150 }, (_, n) => item(n));

  await hideNeedsYou(items, undefined, post);

  expect(
    posted.map(([, body]) => (body as { items: HideItem[] }).items.length),
  ).toEqual([100, 50]);
});

test('a refused or failed request is not kept', async () => {
  expect(await hideNeedsYou([item(1)], undefined, recorder(403).post)).toBe(
    false,
  );
  expect(
    await unhideNeedsYou([item(1)], async () => {
      throw new Error('offline');
    }),
  ).toBe(false);
});

const NOW = Date.parse('2026-01-10T12:00:00Z');

test.each([
  [undefined, 'Hidden'],
  ['2026-01-17T12:00:00Z', 'Hidden · back in 7 days'],
  // A server clock a little ahead of the browser's is still seven days.
  ['2026-01-17T12:00:30Z', 'Hidden · back in 7 days'],
  ['2026-01-11T09:00:00Z', 'Hidden · back in 1 day'],
  ['2026-01-10T11:00:00Z', 'Hidden · back in 1 day'],
])('the chip of a hide until %s reads "%s"', (until, chip) => {
  expect(backIn(until, NOW)).toBe(chip);
});

test.each([
  [
    ['leaked secret in demo-org/widgets'],
    undefined,
    'Hid leaked secret in demo-org/widgets.',
  ],
  [
    ['offline runner “demo-runner-1”'],
    7,
    'Hid offline runner “demo-runner-1” for 7 days.',
  ],
  [['a', 'b', 'c'], undefined, 'Hid 3 items.'],
  [['a', 'b'], 7, 'Hid 2 items for 7 days.'],
])('a hide is told as a sentence', (names, days, sentence) => {
  expect(hiddenSentence(names, days)).toBe(sentence);
});

test('a hide of one kind is counted by that kind', () => {
  expect(hiddenSentence(['a', 'b'], undefined, 'secretAlert')).toBe(
    'Hid 2 leaked secrets.',
  );
});

test('what was just asked for stands over what the list still says', () => {
  const override = { hidden: true, until: undefined, pending: true };

  expect(resolveHiding({}, override).hidden).toBe(true);
  expect(resolveHiding({ hidden: true }).hidden).toBe(true);
  expect(
    resolveHiding({ hidden: true }, { hidden: false, pending: true }).hidden,
  ).toBe(false);
});

test('an answer is dropped once it is kept and the list agrees', () => {
  expect(isSettled({}, { hidden: true, pending: false })).toBe(false);
  expect(isSettled({ hidden: true }, { hidden: true, pending: true })).toBe(
    false,
  );
  expect(isSettled({ hidden: true }, { hidden: true, pending: false })).toBe(
    true,
  );
  expect(isSettled({}, { hidden: false, pending: false })).toBe(true);
});
