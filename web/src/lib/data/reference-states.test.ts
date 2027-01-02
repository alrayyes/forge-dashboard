import { describe, expect, test } from 'bun:test';
import {
  createAskLedger,
  markReferences,
  type ReferenceAsk,
  readReferenceStates,
  referenceName,
  referenceStateKey,
  stateWord,
} from './reference-states';

const ask = (number: number, repo = 'o/r'): ReferenceAsk => ({
  forge: 'github',
  repo,
  number,
});

type Body = { items: ReferenceAsk[] };

function server(answer: (item: ReferenceAsk) => string) {
  const bodies: Body[] = [];
  const fetchFn = (async (_url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body)) as Body;
    bodies.push(body);
    return new Response(
      JSON.stringify({
        items: body.items.map((i) => ({ ...i, state: answer(i) })),
      }),
      { status: 200 },
    );
  }) as unknown as typeof fetch;
  return { bodies, fetchFn };
}

describe('readReferenceStates', () => {
  test('asks once for the whole list, each item once', async () => {
    const { bodies, fetchFn } = server(() => 'merged');
    const states = await readReferenceStates(
      [ask(1), ask(2), ask(1), ask(2, 'o/other')],
      fetchFn,
    );
    expect(bodies).toHaveLength(1);
    expect(bodies[0].items).toHaveLength(3);
    expect(states.get(referenceStateKey(ask(1)))).toBe('merged');
  });

  test('cuts a long list into requests of at most 200', async () => {
    const { bodies, fetchFn } = server(() => 'closed');
    const asks = Array.from({ length: 450 }, (_, i) => ask(i + 1));
    const states = await readReferenceStates(asks, fetchFn);
    expect(bodies.map((b) => b.items.length)).toEqual([200, 200, 50]);
    expect(states.size).toBe(450);
  });

  test('sends nothing for an empty list', async () => {
    const { bodies, fetchFn } = server(() => 'open');
    expect((await readReferenceStates([], fetchFn)).size).toBe(0);
    expect(bodies).toHaveLength(0);
  });

  test('a refused or failed request leaves its items unanswered', async () => {
    const refused = (async () =>
      new Response('{}', { status: 500 })) as unknown as typeof fetch;
    expect((await readReferenceStates([ask(1)], refused)).size).toBe(0);
    const failed = (async () => {
      throw new Error('offline');
    }) as unknown as typeof fetch;
    expect((await readReferenceStates([ask(1)], failed)).size).toBe(0);
  });

  test('an answer of a shape it does not know is not kept', async () => {
    const odd = (async () =>
      new Response(
        JSON.stringify({ items: [{ ...ask(1), state: 'weird' }, 7] }),
        { status: 200 },
      )) as unknown as typeof fetch;
    expect((await readReferenceStates([ask(1)], odd)).size).toBe(0);
  });
});

describe('stateWord', () => {
  test('names only an item that is done', () => {
    expect(stateWord('merged')).toBe('merged');
    expect(stateWord('closed')).toBe('closed');
    expect(stateWord('open')).toBeUndefined();
    expect(stateWord('unknown')).toBeUndefined();
    expect(stateWord(undefined)).toBeUndefined();
  });
});

// The test environment has no DOM, so the anchors are minimal stand-ins.
function anchor(repo: string, number: number, text: string) {
  const attrs = new Map<string, string>([
    ['data-ref-repo', repo],
    ['data-ref-number', String(number)],
  ]);
  const classes = new Set<string>();
  return {
    textContent: text,
    classList: {
      add: (c: string) => classes.add(c),
      has: (c: string) => classes.has(c),
    },
    getAttribute: (n: string) => attrs.get(n) ?? null,
    setAttribute: (n: string, v: string) => void attrs.set(n, v),
    hasAttribute: (n: string) => attrs.has(n),
    attrs,
    classes,
  };
}

describe('markReferences', () => {
  test('strikes and names a done item, leaves open and unknown plain', () => {
    const a = [
      anchor('o/r', 1, '#1'),
      anchor('o/r', 2, '#2'),
      anchor('o/r', 3, '#3'),
    ];
    const states = new Map([
      [referenceStateKey(ask(1)), 'merged' as const],
      [referenceStateKey(ask(2)), 'open' as const],
    ]);
    markReferences(a as never, 'github', states);
    expect(a[0].classes.has('ref-struck')).toBe(true);
    expect(a[0].attrs.get('aria-label')).toBe('#1, merged');
    expect(a[1].classes.size).toBe(0);
    expect(a[1].attrs.has('aria-label')).toBe(false);
    expect(a[2].classes.size).toBe(0);
  });
});

describe('referenceName', () => {
  test('puts the state after the number, before where it is', () => {
    expect(referenceName('#21', 'merged')).toBe('#21, merged');
    expect(referenceName('#21', 'closed', 'example-org/shop')).toBe(
      '#21, closed, in example-org/shop, open details',
    );
  });
  test('a plain number keeps the name it had', () => {
    expect(referenceName('#21', 'open', 'example-org/shop')).toBe(
      '#21 in example-org/shop, open details',
    );
    expect(referenceName('#21', undefined)).toBe('#21');
  });
});

describe('an out-of-range number costs only itself (#7664)', () => {
  test('numbers outside 1 to 2147483647 and long repos are not sent', async () => {
    const { bodies, fetchFn } = server(() => 'merged');
    const states = await readReferenceStates(
      [
        ask(0),
        ask(-3),
        ask(99999999999),
        ask(2147483648),
        ask(2147483647),
        ask(1.5),
        ask(5, 'o/'.padEnd(201, 'x')),
        ask(7),
      ],
      fetchFn,
    );
    expect(bodies).toHaveLength(1);
    expect(bodies[0].items.map((i) => i.number)).toEqual([2147483647, 7]);
    expect(states.get(referenceStateKey(ask(7)))).toBe('merged');
  });

  test('nothing is sent when every number is out of range', async () => {
    const { bodies, fetchFn } = server(() => 'open');
    await readReferenceStates([ask(99999999999)], fetchFn);
    expect(bodies).toHaveLength(0);
  });
});

describe('createAskLedger', () => {
  test('hands out a number once, however often it is seen', () => {
    const ledger = createAskLedger();
    expect(ledger.take([ask(1), ask(2), ask(1)])).toEqual([ask(1), ask(2)]);
    expect(ledger.take([ask(1), ask(2), ask(3)])).toEqual([ask(3)]);
    expect(ledger.take([ask(1), ask(3)])).toEqual([]);
  });

  test('hands out only valid numbers', () => {
    const ledger = createAskLedger();
    expect(ledger.take([ask(0), ask(99999999999), ask(4)])).toEqual([ask(4)]);
  });

  test('a number left unanswered or unknown is handed out once more', () => {
    const ledger = createAskLedger();
    const asked = ledger.take([ask(1), ask(2), ask(3)]);
    ledger.record(
      asked,
      new Map([
        [referenceStateKey(ask(1)), 'merged'],
        [referenceStateKey(ask(2)), 'unknown'],
      ]),
    );
    expect(ledger.retry()).toEqual([ask(2), ask(3)]);
    ledger.record([ask(2), ask(3)], new Map());
    expect(ledger.retry()).toEqual([]);
  });

  test('a retry does not count a number twice across polls', async () => {
    const { bodies, fetchFn } = server(() => 'open');
    const ledger = createAskLedger();
    const page = [ask(1), ask(2)];
    for (let poll = 0; poll < 3; poll++) {
      const fresh = ledger.take(page);
      if (fresh.length)
        ledger.record(fresh, await readReferenceStates(fresh, fetchFn));
    }
    expect(bodies).toHaveLength(1);
    expect(ledger.retry()).toEqual([]);
  });

  test('an expanded card asks only for its new numbers', async () => {
    const { bodies, fetchFn } = server(() => 'merged');
    const ledger = createAskLedger();
    for (const page of [
      [ask(1), ask(2)],
      [ask(1), ask(2), ask(3)],
    ]) {
      const fresh = ledger.take(page);
      ledger.record(fresh, await readReferenceStates(fresh, fetchFn));
    }
    expect(bodies.map((b) => b.items.map((i) => i.number))).toEqual([
      [1, 2],
      [3],
    ]);
  });
});
