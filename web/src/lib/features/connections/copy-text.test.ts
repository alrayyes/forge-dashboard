import { describe, expect, test } from 'bun:test';
import { copySaid, copyText } from './copy-text';

describe('copyText', () => {
  test('writes through the clipboard', async () => {
    const written: string[] = [];
    const outcome = await copyText('https://board.example.com', {
      clipboard: {
        writeText: async (t) => {
          written.push(t);
        },
      },
    });
    expect(outcome).toBe('copied');
    expect(written).toEqual(['https://board.example.com']);
  });

  test('a refused clipboard write falls back to the selection copy', async () => {
    const outcome = await copyText('x', {
      clipboard: { writeText: () => Promise.reject(new Error('denied')) },
      select: () => true,
    });
    expect(outcome).toBe('copied');
  });

  test('no clipboard at all falls back to the selection copy', async () => {
    expect(await copyText('x', { select: () => true })).toBe('copied');
  });

  test('both refused is a failure, not a success', async () => {
    const outcome = await copyText('x', {
      clipboard: { writeText: () => Promise.reject(new Error('denied')) },
      select: () => false,
    });
    expect(outcome).toBe('failed');
  });

  test('a selection copy that throws is a failure', async () => {
    const outcome = await copyText('x', {
      select: () => {
        throw new Error('no');
      },
    });
    expect(outcome).toBe('failed');
  });

  test('nothing to copy with is a failure', async () => {
    expect(await copyText('x', {})).toBe('failed');
  });
});

describe('copySaid', () => {
  test('says Copied, and on failure how to carry on by hand', () => {
    expect(copySaid('copied')).toBe('Copied');
    expect(copySaid('failed')).toMatch(/^Couldn't copy\. Select the address/);
  });
});
