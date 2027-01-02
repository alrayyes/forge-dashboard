/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';

// The attribute chips on a row (auto-merge on, draft, bot, out of date,
// #1563): their text, and the icon drawn in the same colour, against the two
// backgrounds a row has, in both themes: the tokens read from style.css, the
// chip's rules from its component and whatever style.css still adds. The chip
// is outlined with no fill of its own, so the row's --surface (or
// --surface-sunken on hover) is what sits behind it. 4.5:1 is WCAG 2.2
// 1.4.3 for text, which also covers the icon's 3:1 (1.4.11).
// https://www.w3.org/TR/WCAG22/#contrast-minimum
// The Out of date chip is the one exception: it is drawn in the warning
// colour on --warning-bg so a stale pull request stands out. Its text and icon
// are measured against its own fill at 4.5:1, and its outline and the fill's
// edge against the row at 3:1 (1.4.11), so it holds in both themes.
// An overdue due date chip (#8059) does the same, so it is measured the same.
// The outline of the other chips is not measured: the word names the chip, so the outline is not
// needed to identify it (1.4.11 covers parts needed to understand a control).

const read = (path: string) =>
  readFileSync(new URL(path, import.meta.url), 'utf8');

const css = read('../style.css');

// A component's rules as the page gets them: its <style> block with each
// :global(selector) unwrapped.
const componentCss = (path: string) =>
  (read(path).match(/<style>([\s\S]*)<\/style>/)?.[1] ?? '').replace(
    /:global\(((?:[^()]|\([^()]*\))*)\)/g,
    '$1',
  );

const outsideCss = componentCss('./OutsideContributorChip.svelte');
const needsCss = componentCss('./ui/NeedsYouChip.svelte');
const chipCss = `${componentCss('./ui/AttrChip.svelte')}\n${outsideCss}\n${needsCss}\n${css}`;

function block(source: string, selector: string): string {
  const start = source.indexOf(selector);
  if (start < 0) throw new Error(`no ${selector} in style.css`);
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
const themes: [string, Map<string, string>][] = [
  ['light', light],
  [
    'prefers-color-scheme: dark',
    new Map([
      ...light,
      ...tokens(
        block(
          block(css, '@media (prefers-color-scheme: dark)'),
          ':root:not([data-theme="light"])',
        ),
      ),
    ]),
  ],
  [
    'data-theme=dark',
    new Map([...light, ...tokens(block(css, ':root[data-theme="dark"]'))]),
  ],
];

function resolve(value: string, theme: Map<string, string>): string {
  const ref = value.match(/^var\((--[\w-]+)\)$/);
  if (!ref) return value;
  const next = theme.get(ref[1]);
  if (!next) throw new Error(`${ref[1]} is not defined`);
  return resolve(next, theme);
}

function luminance(hex: string): number {
  const raw = hex.replace('#', '');
  const digits = raw.length === 3 ? [...raw].map((c) => c + c).join('') : raw;
  if (!/^[0-9a-f]{6}$/i.test(digits)) throw new Error(`not a hex: ${hex}`);
  const n = Number.parseInt(digits, 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function ratio(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

const declared = (body: string, prop: string) =>
  body.match(new RegExp(`(?:^|[\\s;])${prop}:\\s*([^;]+?)\\s*(?:;|$)`))?.[1];

// The chips with a fill of their own: Out of date, an overdue due date, and
// "Needs you" in amber and red (#8876).
const filled = [
  '.attr-chip.behind',
  '.attr-chip.overdue',
  '.attr-chip.needs-amber',
  '.attr-chip.needs-red',
];

// The chips that keep no fill but draw their words in a colour of their own:
// the outside contributor mark.
const outlined = ['.attr-chip.outside'];

// Such a chip may colour its words and outline, and nothing else.
function outlinedProblems(selector: string, body: string): string[] {
  const problems = declared(body, 'color') ? [] : [`${selector} sets no color`];
  for (const prop of ['background', 'opacity'])
    if (declared(body, prop)) problems.push(`${selector} sets ${prop}`);
  return problems;
}

// A filled chip brings its own colours, all of them, and keeps opaque.
function filledProblems(selector: string, body: string): string[] {
  const problems = ['color', 'background', 'border-color']
    .filter((prop) => !declared(body, prop))
    .map((prop) => `${selector} sets no ${prop}`);
  if (declared(body, 'opacity')) problems.push(`${selector} sets opacity`);
  return problems;
}

// The label dot is a decoration, aria-hidden and never text: its colour is the
// forge's own, and the chip's ink and fill stay as measured here. The Merged
// chip's pair is measured in merged-pill-contrast.test.ts.
const measuredElsewhere = (selector: string) =>
  (/::before\s*$/.test(selector) && /--label-dot/.test(selector)) ||
  selector === '.attr-chip.merged-pill';

// What one rule besides .attr-chip itself changes without being measured.
function ruleProblems(selector: string, body: string): string[] {
  if (!/\.attr-chip\b/.test(selector) || selector === '.attr-chip') return [];
  if (measuredElsewhere(selector)) return [];
  if (filled.includes(selector)) return filledProblems(selector, body);
  if (outlined.includes(selector)) return outlinedProblems(selector, body);
  return ['color', 'background', 'opacity', 'border-color']
    .filter((prop) => declared(body, prop))
    .map((prop) => `${selector} sets ${prop}`);
}

// The chip's own declarations, found from the stylesheet. Anything that could
// change what is measured without being measured is a problem.
function chipProblems(source: string): string[] {
  const problems: string[] = [];
  const own = block(source, '.attr-chip {');
  if (!declared(own, 'color')) problems.push('.attr-chip sets no color');
  if (declared(own, 'background') !== 'transparent')
    problems.push('.attr-chip draws a fill');
  for (const m of source.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const selector = m[1].replace(/\/\*[\s\S]*?\*\//g, '').trim();
    problems.push(...ruleProblems(selector, m[2]));
  }
  return problems;
}

function failures(
  source: string,
  theme: Map<string, string>,
  selector = '.attr-chip',
): string[] {
  const own = block(source, `${selector} {`);
  const text = resolve(declared(own, 'color') ?? '', theme);
  return ['--surface', '--surface-sunken'].flatMap((token) => {
    const bg = resolve(`var(${token})`, theme);
    const out: string[] = [];
    const t = ratio(text, bg);
    if (t < 4.5) out.push(`text on ${token} is ${t.toFixed(2)}:1`);
    return out;
  });
}

// A filled chip: its own text on its own fill, and its outline against the two
// row backgrounds.
function filledFailures(
  selector: string,
  source: string,
  theme: Map<string, string>,
): string[] {
  const own = block(source, `${selector} {`);
  const text = resolve(declared(own, 'color') ?? '', theme);
  const fill = resolve(declared(own, 'background') ?? '', theme);
  const edge = resolve(declared(own, 'border-color') ?? '', theme);
  const out: string[] = [];
  const t = ratio(text, fill);
  if (t < 4.5) out.push(`text on its fill is ${t.toFixed(2)}:1`);
  for (const token of ['--surface', '--surface-sunken']) {
    const bg = resolve(`var(${token})`, theme);
    const e = ratio(edge, bg);
    if (e < 3) out.push(`outline on ${token} is ${e.toFixed(2)}:1`);
  }
  return out;
}

describe('attribute chip colours', () => {
  test('nothing else changes a chip colour, fill or opacity', () => {
    const problems = chipProblems(chipCss);
    if (problems.length > 0)
      throw new Error(
        `Extend attr-chip-contrast.test.ts to measure this first: ${problems.join('; ')}`,
      );
  });

  for (const [name, theme] of themes) {
    test(`text and icon read at 4.5:1 in the ${name} theme`, () => {
      expect(failures(chipCss, theme)).toEqual([]);
    });

    for (const selector of outlined) {
      test(`${selector} is readable in the ${name} theme`, () => {
        expect(failures(outsideCss, theme, selector)).toEqual([]);
      });
    }

    for (const selector of filled) {
      test(`${selector} is readable in the ${name} theme`, () => {
        expect(filledFailures(selector, chipCss, theme)).toEqual([]);
      });
    }
  }
});

describe('on a synthetic stylesheet', () => {
  const sheet = (color: string, extra = '') =>
    `.attr-chip { color: ${color}; border: 1px solid var(--ink); background: transparent; }\n${extra}`;

  test('a pale text colour fails', () => {
    expect(failures(sheet('#ff0'), light).length).toBeGreaterThan(0);
  });

  test('an override, a fill and a missing rule are flagged', () => {
    expect(
      chipProblems(sheet('#000', '.attr-chip.draft { color: red; }')),
    ).toHaveLength(1);
    expect(chipProblems(sheet('#000').replace('transparent', '#eee'))).toEqual([
      '.attr-chip draws a fill',
    ]);
    expect(() => chipProblems('.nothing { }')).toThrow();
  });

  test('the Out of date chip sets all three colours and no opacity', () => {
    const behind = '.attr-chip.behind { color: #000; opacity: 0.5; }';
    expect(chipProblems(sheet('#000', behind))).toEqual([
      '.attr-chip.behind sets no background',
      '.attr-chip.behind sets no border-color',
      '.attr-chip.behind sets opacity',
    ]);
  });

  test('the label dot and the Merged chip are measured elsewhere', () => {
    const extra = [
      '.attr-chip[style*="--label-dot"]::before { background: red; }',
      '.attr-chip.merged-pill { color: red; }',
    ].join('\n');
    expect(chipProblems(sheet('#000', extra))).toEqual([]);
  });

  test('a ::before without the label dot colour is flagged', () => {
    expect(
      chipProblems(sheet('#000', '.attr-chip::before { opacity: 0.5; }')),
    ).toEqual(['.attr-chip::before sets opacity']);
  });

  test('a chip with no colour of its own is flagged', () => {
    expect(chipProblems('.attr-chip { background: transparent; }')).toEqual([
      '.attr-chip sets no color',
    ]);
  });
});
