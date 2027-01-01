/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

// Disclaimer, Privacy and Help share one text-page layout and one set of
// reading tokens, so they cannot drift. The sizes live in TextPage.svelte, and
// it must use them; a page that sets its own fails here. The pages are found
// by importing TextPage, so Help is covered the day it does.
// https://github.com/alrayyes/forge-dashboard/issues/6166

const read = (...parts: string[]) =>
  readFileSync(join(import.meta.dir, ...parts), 'utf8');
const shell = read('lib', 'shell', 'TextPage.svelte');

const pageFiles = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory()
      ? pageFiles(join(dir, e.name))
      : e.name === '+page.svelte'
        ? [join(dir, e.name)]
        : [],
  );
const pages = pageFiles(join(import.meta.dir, 'routes')).filter((f) =>
  /import\s+TextPage\b/.test(readFileSync(f, 'utf8')),
);

const TOKENS: [string, string][] = [
  ['--text-body', '1rem'],
  ['--text-leading', '1.6'],
  ['--text-measure', '68ch'],
  ['--text-h1', '1.75rem'],
  ['--text-h2', '1.3125rem'],
  ['--text-h3', '1.09375rem'],
  ['--text-code', '0.875rem'],
  ['--text-code-leading', '1.55'],
  ['--text-table', '0.9375rem'],
  ['--text-cell-pad', '9px 14px'],
  ['--text-callout-accent', '4px'],
];

// The rule block a declaration sits in, without the :root-style declarations.
const declarations = (css: string, prop: RegExp) =>
  [...css.matchAll(prop)].map((m) => m[0]);

describe('the text-page tokens', () => {
  test.each(TOKENS)('%s is %s', (name, value) => {
    expect(shell).toContain(`${name}: ${value};`);
  });

  test.each(TOKENS)('the shell consumes %s', (name) => {
    expect(shell).toContain(`var(${name})`);
  });

  test('headings scale down on a phone', () => {
    expect(shell).toMatch(/@media \(max-width: 600px\)[\s\S]*--text-h1/);
  });

  test('every font size and line height in the shell is a token', () => {
    const literal = declarations(
      shell,
      /(?:font-size|line-height|font)\s*:\s*(?!\s|var\()[^;]+;/g,
    );
    expect(literal).toEqual([]);
  });

  test('the text column is capped at the measure and left-aligned', () => {
    expect(shell).toMatch(/max-width:\s*calc\(var\(--text-measure\)/);
    expect(shell).toMatch(/\.legal-body\s*\{[^}]*text-align:\s*left;/);
    expect(shell).not.toMatch(/text-align:\s*(justify|center|right)/);
  });
});

describe('the pages on the text page', () => {
  test('include Disclaimer and Privacy', () => {
    expect(pages.length).toBeGreaterThanOrEqual(2);
  });

  // Help's pages are the repo's docs, which carry no date of their own.
  test.each(pages.filter((f) => !f.includes('/help/')))(
    '%s passes a date',
    (file) => {
      expect(readFileSync(file, 'utf8')).toMatch(/updated="\d{4}-\d{2}-\d{2}"/);
    },
  );

  test('include Help', () => {
    expect(pages.filter((f) => f.includes('/help/')).length).toBe(2);
  });

  test.each(pages.map((f) => [f.replace(/^.*routes\//, ''), f]))(
    '%s sets no style of its own',
    (_name, file) => {
      const source = readFileSync(file, 'utf8');
      expect(source).not.toMatch(/<style|\sstyle\s*=|\bstyle:/);
      expect(source).not.toMatch(
        /\b(font|text-align|line-height|[a-z-]*width|[a-z-]*size)\s*:/,
      );
    },
  );
});

describe('the shell', () => {
  test('shows Last updated under the h1', () => {
    expect(shell).toMatch(/<h1[^>]*>[\s\S]*<\/h1>[\s\S]*Last updated <time/);
  });

  test('wraps a long word instead of overflowing a narrow screen', () => {
    // On the outer wrapper, so the h1 outside the card wraps too (#6957).
    const wrap = shell.match(/\.legal-wrap\s*\{([^}]*)\}/)?.[1] ?? '';
    expect(wrap).toMatch(/overflow-wrap:\s*anywhere/);
  });
});
