/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import { createAutoMergedAnnouncer } from './auto-merged-announcer';
import { AUTO_MERGED_SEEN_KEY } from './row-state';

function memory(initial?: string) {
  const data = new Map<string, string>();
  if (initial) data.set(AUTO_MERGED_SEEN_KEY, initial);
  return {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
    data,
  };
}

const merged = (n: number) => ({
  forge: 'github',
  fullName: 'o/r',
  number: n,
  mergedAt: '2026-12-09T10:00:00Z',
  message: `merged ${n}`,
});

describe('auto-merged announcer', () => {
  test('each merge is announced once, also across a reload', () => {
    const store = memory();
    const said: string[] = [];
    const announce = createAutoMergedAnnouncer(
      (m) => said.push(m),
      () => store,
    );
    announce([merged(1)]);
    announce([merged(1), merged(2)]);
    expect(said).toEqual(['merged 1', 'merged 2']);
    createAutoMergedAnnouncer(
      (m) => said.push(m),
      () => store,
    )([merged(2)]);
    expect(said).toHaveLength(2);
  });

  test('a blocked localStorage, which throws on access, still announces', () => {
    const said: string[] = [];
    const original = Object.getOwnPropertyDescriptor(
      globalThis,
      'localStorage',
    );
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      get() {
        throw new Error('SecurityError');
      },
    });
    try {
      createAutoMergedAnnouncer((m) => said.push(m))([merged(1)]);
    } finally {
      if (original) Object.defineProperty(globalThis, 'localStorage', original);
      else Reflect.deleteProperty(globalThis, 'localStorage');
    }
    expect(said).toEqual(['merged 1']);
  });

  test('a storage that is blocked or holds rubbish still announces', () => {
    const said: string[] = [];
    createAutoMergedAnnouncer(
      (m) => said.push(m),
      () => memory('{nope'),
    )([merged(1)]);
    expect(said).toEqual(['merged 1']);
  });
});
