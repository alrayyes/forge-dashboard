import { describe, expect, test } from 'bun:test';
import {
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
