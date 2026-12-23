/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';

// No filter control types its own height, radius or text size (#8331): each
// reads a --filter-* token, so one value changes in one place. The measured
// result is in filter-control-spec.component.ts.
//
// The literal lists below hold the sizes the controls used to type. When a new
// size shows up (a 34px height, a 14px type size), add it to SIZE, FONT or
// RADIUS, or the guard misses the next one.

const css = readFileSync(new URL('../style.css', import.meta.url), 'utf8');

const CONTROL =
  /\.(filter-pill|ci-filter-pill|col-filter|group-select|label-filter-button|text-filter|clear-filters|drafts-toggle|filters-trigger|mb-search|filter-field)(?![\w-])/;
const SIZE = /(?:^|[;\s])(?:min-)?height:\s*(?:29|30|32|36)px/;
const FONT = /font-size:\s*(?:0\.75rem|0\.8125rem|13px|12px)/;
const RADIUS = /border-radius:\s*(?:6px|999px|10px)/;

// Every "selector { body }" pair, at any @media depth.
function rules(source: string): { selector: string; body: string }[] {
  const out: { selector: string; body: string }[] = [];
  for (const m of source.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    out.push({ selector: m[1].replace(/\/\*[\s\S]*?\*\//g, ''), body: m[2] });
  }
  return out;
}

describe('the filter controls', () => {
  const controls = rules(css).filter((r) => CONTROL.test(r.selector));

  test('are found in the stylesheet', () => {
    expect(controls.length).toBeGreaterThan(20);
  });

  test.each([
    ['height', SIZE],
    ['text size', FONT],
    ['radius', RADIUS],
  ])('hold no typed %s', (_name, pattern) => {
    const typed = controls
      .filter((r) => pattern.test(r.body))
      .map((r) => r.selector.trim().replace(/\s+/g, ' '));
    expect(typed).toEqual([]);
  });

  test('read their scale from the tokens', () => {
    const root = css.match(/:root\s*\{([^}]*--filter-h:[^}]*)\}/)?.[1] ?? '';
    for (const token of [
      '--filter-h',
      '--filter-hit',
      '--filter-font',
      '--filter-radius-pill',
      '--filter-radius-field',
      '--filter-hover-border',
    ]) {
      expect(root).toContain(token);
    }
  });
});
