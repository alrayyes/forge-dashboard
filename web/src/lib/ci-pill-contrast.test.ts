/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';

// The CI pill's words against its track and against its fill, in both themes,
// read straight from the stylesheet. axe-core files these as "incomplete", never
// as a violation (a single digit can't be told from decoration), so a pill
// with an unreadable colour passes every axe journey; the ratio is measured
// here instead, the way the menu pills' is (nav-pill-contrast.test.ts, #1527).
// 4.5:1 is WCAG 1.4.3 for text of this size.
// https://www.w3.org/TR/WCAG22/#contrast-minimum

// The pill's rules live in CiPill.svelte; its :global() wrappers are dropped
// so the selectors read as the browser gets them. They go after /style.css, the
// order the page loads them in.
const read = (path: string) =>
  readFileSync(new URL(path, import.meta.url), 'utf8');
const componentCss = (path: string) =>
  (read(path).match(/<style>([\s\S]*)<\/style>/)?.[1] ?? '').replace(
    /:global\(((?:[^()]|\((?:[^()]|\([^()]*\))*\))*)\)/g,
    '$1',
  );
const css = read('../style.css') + componentCss('./ui/CiPill.svelte');

function block(source: string, selector: string): string {
  const start = source.indexOf(selector);
  if (start < 0) throw new Error(`no ${selector} in the stylesheets`);
  const open = source.indexOf('{', start);
  let depth = 0;
  for (let i = open; i < source.length; i++) {
    if (source[i] === '{') depth++;
    if (source[i] === '}' && --depth === 0) return source.slice(open + 1, i);
  }
  throw new Error(`unclosed ${selector}`);
}

function tokens(body: string): Map<string, string> {
  const found = new Map<string, string>();
  for (const m of body.matchAll(/(--[\w-]+):\s*([^;]+);/g)) {
    found.set(m[1], m[2].trim());
  }
  return found;
}

const light = tokens(block(css, ':root {'));
const dark = (body: string) => new Map([...light, ...tokens(body)]);
const themes: [string, Map<string, string>][] = [
  ['light', light],
  [
    'prefers-color-scheme: dark',
    dark(
      block(
        block(css, '@media (prefers-color-scheme: dark)'),
        ':root:not([data-theme="light"])',
      ),
    ),
  ],
  ['data-theme=dark', dark(block(css, ':root[data-theme="dark"]'))],
];

function resolve(value: string, theme: Map<string, string>): string {
  const ref = value.match(/^var\((--[\w-]+)\)$/);
  if (!ref) return value;
  const next = theme.get(ref[1]);
  if (!next) throw new Error(`${ref[1]} is not defined`);
  return resolve(next, theme);
}

function luminance(hex: string): number {
  const digits =
    hex.length === 4
      ? [...hex.slice(1)].map((c) => c + c).join('')
      : hex.slice(1);
  if (!/^[0-9a-f]{6}$/i.test(digits))
    throw new Error(`not a hex colour: ${hex}`);
  const n = Number.parseInt(digits, 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

// https://www.w3.org/TR/WCAG22/#dfn-contrast-ratio
function ratio(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

const declared = (body: string, prop: string) =>
  body.match(new RegExp(`(?:^|[\\s;])${prop}:\\s*([^;]+?)\\s*(?:;|$)`))?.[1];

// The custom properties a state rule sets: --ci-ink (the word on an empty
// track), --ci-fill (the fill) and --ci-bg (the plain pill's own background).
// A rule can list several selectors (cancelled and unknown share one), so the
// rule is found by the selector list it holds the selector in.
const prop = (source: string, selector: string, name: string) => {
  for (const m of source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const list = m[1].split(',').map((x) => x.trim());
    if (list.includes(selector)) {
      const found = declared(m[2], name);
      if (found) return found;
    }
  }

  return undefined;
};

// A pill with a fill draws the word twice: in the state's ink over the empty
// track, and in the ink-on-fill token over the fill. The overlay is clipped at
// the fill's edge, so every fill level shows some mix of the two pairs and
// each pair is measured whole.
const FILLED = [
  '.ci-pill.success',
  '.ci-pill.failure',
  '.ci-pill.pending',
  '.ci-pill.pending.queued',
];
// The pills with no fill: the state's own pair.
const PLAIN = [
  ...FILLED,
  '.ci-pill.success.all-skipped',
  '.ci-pill.cancelled',
  '.ci-pill.unknown',
  '.ci-pill.none',
  '.ci-pill.awaiting',
];

type Pair = [label: string, fg: string, bg: string];

function pairs(source: string, theme: Map<string, string>): Pair[] {
  const r = (v: string | undefined) => resolve(v ?? '', theme);
  const track = r(
    declared(block(source, '.ci-pill.filled .ci-track {'), 'background'),
  );
  const onFill = r('var(--ci-ink-on-fill)');
  const list: Pair[] = [];
  for (const sel of FILLED) {
    const ink = r(prop(source, sel, '--ci-ink'));
    const fill = r(prop(source, sel, '--ci-fill'));
    list.push([`${sel} word on the empty track`, ink, track]);
    list.push([`${sel} word on its fill`, onFill, fill]);
  }
  for (const sel of PLAIN) {
    list.push([
      `${sel} plain pill`,
      r(prop(source, sel, '--ci-ink')),
      r(prop(source, sel, '--ci-bg')),
    ]);
  }
  const count = r(declared(block(source, '.ci-count {'), 'color'));
  list.push(['the count on the row', count, r('var(--surface)')]);
  // A row's hover and focus tint (.row:hover, .row:focus-within).
  list.push([
    'the count on a hovered or focused row',
    count,
    r('var(--surface-sunken)'),
  ]);

  return list;
}

const below = (list: Pair[], min: number, scale = (c: string) => c) =>
  list.flatMap(([label, fg, bg]) => {
    const n = ratio(scale(fg), scale(bg));

    return n >= min ? [] : [`${label} is ${n.toFixed(2)}:1`];
  });

describe('CI pill colours', () => {
  for (const [name, theme] of themes) {
    test(`every word reads at 4.5:1 on its track and on its fill in the ${name} theme`, () => {
      expect(below(pairs(css, theme), 4.5)).toEqual([]);
    });
  }

  test('Queued is blue, never --neutral (3.52:1 on white)', () => {
    expect(prop(css, '.ci-pill.pending.queued', '--ci-ink')).toBe(
      'var(--queued)',
    );
    expect(prop(css, '.ci-pill.pending.queued', '--ci-fill')).toBe(
      'var(--queued)',
    );
  });

  test('fails when the ink on the fill is made unreadable', () => {
    const bad = new Map(light).set('--ci-ink-on-fill', '#000000');

    expect(below(pairs(css, bad), 4.5).length).toBeGreaterThan(0);
  });
});

// The track dims on hover with a brightness filter, which scales the word, the
// fill and the track alike. A filter takes a ratio down a little, so the
// hovered pairs are measured too (#2004).
function hoverFactor(source: string): number {
  const rule = declared(
    block(source, 'button.ci-pill:hover .ci-track {'),
    'filter',
  );
  const factor = rule?.match(/^brightness\(([\d.]+)\)$/)?.[1];
  if (!factor) throw new Error(`the hover filter is not a brightness: ${rule}`);

  return Number(factor);
}

function dim(hex: string, factor: number): string {
  const digits =
    hex.length === 4
      ? [...hex.slice(1)].map((c) => c + c).join('')
      : hex.slice(1);
  const n = Number.parseInt(digits, 16);
  const parts = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) =>
    Math.round(v * factor)
      .toString(16)
      .padStart(2, '0'),
  );

  return `#${parts.join('')}`;
}

// The count sits beside the track, outside the filter, and the No checks pill
// is a badge, which opens nothing and so never dims.
const hoverable = (list: Pair[]) =>
  list.filter(
    ([l]) => !l.startsWith('the count') && !l.startsWith('.ci-pill.none'),
  );

describe('CI pill colours on hover', () => {
  for (const [name, theme] of themes) {
    test(`every word still reads at 4.5:1 while hovered in the ${name} theme`, () => {
      const factor = hoverFactor(css);
      const inTrack = hoverable(pairs(css, theme));

      expect(below(inTrack, 4.5, (c) => dim(c, factor))).toEqual([]);
    });
  }

  test('fails when the hover dims the pill too far', () => {
    const bad = css.replace(
      /(button\.ci-pill:hover \.ci-track \{[^}]*filter:)\s*[^;]+;/,
      '$1 brightness(0.5);',
    );
    const inTrack = hoverable(pairs(bad, light));

    expect(
      below(inTrack, 4.5, (c) => dim(c, hoverFactor(bad))).length,
    ).toBeGreaterThan(0);
  });
});

// The popover's rows (#6099) draw their word and glyph in the dialog's state
// colours on the popover's own surface, so each kind is measured there: 4.5:1
// for the word (1.4.3) and 3:1 for the glyph (1.4.11), in both themes.
const TIP_ROWS = [
  'passed',
  'failed',
  'running',
  'waiting',
  'held',
  'cancelled',
  'unknown',
  'skipped',
];
const tipPairs = (source: string, theme: Map<string, string>): Pair[] =>
  TIP_ROWS.map((kind) => {
    const sel = `.ci-tip-row[data-kind="${kind}"]`;
    const color = prop(source, sel, 'color');
    if (!color) throw new Error(`${sel} sets no colour`);

    return [
      `the ${kind} row on the popover`,
      resolve(color, theme),
      resolve(
        declared(block(source, '.ci-tip-box {'), 'background') ?? '',
        theme,
      ),
    ];
  });

describe('CI pill popover row colours', () => {
  for (const [name, theme] of themes) {
    test(`every row reads at 4.5:1 on the popover in the ${name} theme`, () => {
      expect(below(tipPairs(css, theme), 4.5)).toEqual([]);
    });
  }

  test('fails when a row colour is unreadable on the popover', () => {
    const bad = css.replace(
      /(\.ci-tip-row\[data-kind="failed"\] \{\s*color:)[^;]+;/,
      '$1 #ffff00;',
    );

    expect(below(tipPairs(bad, light), 4.5).length).toBeGreaterThan(0);
  });
});
