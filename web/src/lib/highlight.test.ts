/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import { highlight, type Line } from './highlight';

// The JavaScript regex engine is experimental, so the grammars the dashboard's
// readers meet most are proven to load and to colour here (#6841).
const SAMPLES: Record<string, string> = {
  go: 'package main\n\nfunc main() {\n\tfmt.Println("hi", 1)\n}\n',
  ts: 'export function f<T>(x: T): number {\n  return 1; // c\n}\n',
  js: 'const a = () => `x${1}`;\n',
  json: '{"a": [1, true, null], "b": "c"}\n',
  yaml: '# c\na:\n  - b: "x"\n  - c: 1\n',
  sh: 'echo "$HOME" | grep -v x # c\n',
  diff: '--- a\n+++ b\n@@ -1 +1 @@\n-old\n+new\n',
  python: 'def f(x):\n    return f"{x}"  # c\n',
  rust: 'fn main() {\n    let x: u32 = 1; // c\n}\n',
  sql: "SELECT a FROM t WHERE b = 'x';\n",
  html: '<div class="a">x</div>\n',
  css: 'a { color: red; } /* c */\n',
  svelte: '<script lang="ts">let a = 1;</script>\n<p>{a}</p>\n',
  dockerfile: 'FROM alpine\nRUN echo "hi" # c\n',
  markdown: '# hi\n\n- **a** `b`\n',
};

const text = (lines: Line[]) =>
  lines.map((l) => l.map((s) => s.text).join('')).join('\n');

describe('highlight', () => {
  for (const [lang, code] of Object.entries(SAMPLES)) {
    test(`${lang}: colours tokens and keeps the text`, async () => {
      const lines = await highlight(code, lang);
      expect(lines).not.toBeNull();
      expect(text(lines ?? [])).toBe(code);
      const classes = new Set((lines ?? []).flat().map((s) => s.cls));
      classes.delete(null);
      expect(classes.size).toBeGreaterThan(0);
    });
  }

  test('an alias names its language', async () => {
    const lines = await highlight('const a = 1;\n', 'typescript');
    expect(lines?.flat().some((s) => s.cls !== null)).toBe(true);
  });

  test('an unknown language is left plain', async () => {
    expect(await highlight('x', 'no-such-language')).toBeNull();
  });

  test('a name from the object prototype is not a language', async () => {
    for (const name of [
      '__proto__',
      'constructor',
      'toString',
      'hasOwnProperty',
    ]) {
      expect(await highlight('x', name)).toBeNull();
    }
  });

  test('markup is text, never a tag', async () => {
    const code = '<script>alert("&")</script>\n';
    const lines = await highlight(code, 'html');
    expect(text(lines ?? [])).toBe(code);
    for (const s of (lines ?? []).flat()) {
      expect(s.cls === null || /^[a-z-]+$/.test(s.cls)).toBe(true);
    }
  });

  test('a block past the size cap stays plain', async () => {
    expect(await highlight('a'.repeat(50_001), 'js')).toBeNull();
  });

  test('a block at the size cap is still coloured', async () => {
    const lines = await highlight(`${'a'.repeat(49_999)}\n`, 'js');
    expect(lines).not.toBeNull();
  });

  test('empty and blank source does not throw', async () => {
    expect(text((await highlight('', 'js')) ?? [])).toBe('');
    expect(text((await highlight('\n\n', 'js')) ?? [])).toBe('\n\n');
  });
});

// Shiki stops a line after a time limit and hands back the rest uncoloured,
// with no error, so the block would stay plain for good (#7246). A clock that
// jumps on every reading stands in for a slow device.
async function coloursWhenEveryReadingTakes(ms: number): Promise<boolean> {
  await highlight('a', 'js');
  const now = Date.now;
  let clock = now();
  Date.now = () => {
    clock += ms;
    return clock;
  };
  try {
    const lines = await highlight('const a = 1;', 'js');
    return !!lines?.[0]?.some((span) => span.cls !== null);
  } finally {
    Date.now = now;
  }
}

test('a slow device still gets its colours', async () => {
  expect(await coloursWhenEveryReadingTakes(600)).toBe(true);
});

test('a line that runs far too long is still given up on', async () => {
  expect(await coloursWhenEveryReadingTakes(60_000)).toBe(false);
});
