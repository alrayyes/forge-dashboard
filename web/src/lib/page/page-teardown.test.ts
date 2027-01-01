/// <reference types="bun" />
import { describe, expect, it } from 'bun:test';
import { createPageTeardown } from '#lib/page/page-teardown.js';

describe('createPageTeardown', () => {
  it('is alive and listening until the cleanup runs', () => {
    const page = createPageTeardown();
    expect(page.destroyed()).toBe(false);
    expect(page.leaving.signal.aborted).toBe(false);
  });

  it('stops things in order around the abort, with destroyed already set', () => {
    const page = createPageTeardown();
    const calls: string[] = [];
    const note = (name: string) => () =>
      calls.push(`${name}:${page.destroyed()}:${page.leaving.signal.aborted}`);
    const cleanup = page.teardown({
      beforeAbort: [note('a'), note('b')],
      afterAbort: [note('c'), note('d')],
    });
    expect(calls).toEqual([]);
    cleanup();
    expect(calls).toEqual([
      'a:true:false',
      'b:true:false',
      'c:true:true',
      'd:true:true',
    ]);
  });

  it('ends listeners registered on the signal', () => {
    const page = createPageTeardown();
    let ended = 0;
    page.leaving.signal.addEventListener('abort', () => ended++);
    page.teardown({ beforeAbort: [], afterAbort: [] })();
    expect(ended).toBe(1);
  });
});
