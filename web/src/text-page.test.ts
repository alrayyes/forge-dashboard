/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// Disclaimer, Privacy and (next) Help share one text-page layout and one set of
// reading tokens, so they cannot drift. The sizes live in TextPage.svelte; a
// page that sets its own fails here.
// https://github.com/alrayyes/forge-dashboard/issues/6166

const read = (...parts: string[]) =>
  readFileSync(join(import.meta.dir, ...parts), 'utf8');
const shell = read('lib', 'TextPage.svelte');
const pages = ['disclaimer', 'privacy'];

describe('the text-page tokens', () => {
  test.each([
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
  ])('%s is %s', (name, value) => {
    expect(shell).toContain(`${name}: ${value};`);
  });

  test('headings scale down on a phone', () => {
    expect(shell).toMatch(/@media \(max-width: 600px\)[\s\S]*--text-h1/);
  });
});

describe.each(pages)('the %s page', (name) => {
  const source = read('routes/(app)', name, '+page.svelte');

  test('uses the shared text page and passes a date', () => {
    expect(source).toContain('<TextPage');
    expect(source).toMatch(/updated="\d{4}-\d{2}-\d{2}"/);
  });

  test('sets no size, line height or measure of its own', () => {
    expect(source).not.toMatch(
      /<style|font-size|line-height|max-width|\bwidth:/,
    );
  });
});

describe('the shell', () => {
  test('shows Last updated under the h1', () => {
    expect(shell).toMatch(/<h1>[\s\S]*<\/h1>[\s\S]*Last updated <time/);
  });
});
