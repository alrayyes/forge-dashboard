/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';

// The edge of a text field or dropdown is the part of it that identifies it,
// so it needs 3:1 against what it sits on (WCAG 2.2 SC 1.4.11).
// https://www.w3.org/TR/WCAG22/#non-text-contrast
// --border-strong is 1.62:1 on white, so the filter controls take their own
// token and --border-strong stays a divider colour.
// https://github.com/alrayyes/forge-dashboard/issues/3193

const css = readFileSync(new URL('../style.css', import.meta.url), 'utf8');

const display = readFileSync(
  new URL('./features/settings/DisplaySection.svelte', import.meta.url),
  'utf8',
);
const settings = readFileSync(
  new URL('../routes/(app)/settings/+page.svelte', import.meta.url),
  'utf8',
);

const cardStyles = readFileSync(
  new URL('./ui/CardStyles.svelte', import.meta.url),
  'utf8',
);
const passkeys = readFileSync(
  new URL('./features/integrations/PasskeysCard.svelte', import.meta.url),
  'utf8',
);
const integrations = readFileSync(
  new URL(
    './features/integrations/IntegrationsSection.svelte',
    import.meta.url,
  ),
  'utf8',
);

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
const darkMedia = tokens(
  block(
    block(css, '@media (prefers-color-scheme: dark)'),
    ':root:not([data-theme="light"])',
  ),
);
const darkAttr = tokens(block(css, ':root[data-theme="dark"]'));
const themes: [string, Map<string, string>][] = [
  ['light', light],
  ['prefers-color-scheme: dark', new Map([...light, ...darkMedia])],
  ['data-theme=dark', new Map([...light, ...darkAttr])],
];

function luminance(hex: string): number {
  const n = Number.parseInt(hex.replace('#', ''), 16);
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

// Does any rule whose selector mentions `selector` set its border from the token?
function usesToken(source: string, selector: string): boolean {
  return [...source.matchAll(/([^{}]+)\{([^{}]*)\}/g)].some(
    (m) =>
      m[1].includes(selector) &&
      /border(?:-color)?:[^;]*var\(--control-border\)/.test(m[2]),
  );
}

describe('--control-border', () => {
  for (const [name, theme] of themes) {
    test(`reads at 3:1 on --surface in the ${name} theme`, () => {
      const border = theme.get('--control-border');
      const surface = theme.get('--surface');
      if (!border || !surface) throw new Error('token missing');
      expect(ratio(border, surface)).toBeGreaterThanOrEqual(3);
    });
  }

  test('is #7c8a9b in light and #5f6d82 in dark', () => {
    expect(light.get('--control-border')).toBe('#7c8a9b');
    expect(darkMedia.get('--control-border')).toBe('#5f6d82');
    expect(darkAttr.get('--control-border')).toBe('#5f6d82');
  });

  // A dashed choice (#8336) is dimmed to --ink-3, so the words need 4.5:1.
  for (const [name, theme] of themes) {
    test(`--ink-3 reads at 4.5:1 on --surface in the ${name} theme`, () => {
      const ink = theme.get('--ink-3');
      const surface = theme.get('--surface');
      if (!ink || !surface) throw new Error('token missing');
      expect(ratio(ink, surface)).toBeGreaterThanOrEqual(4.5);
    });
  }

  test('a Show drafts toggle draws as a filter pill, from the token, not --border-strong', () => {
    expect(usesToken(css, '.filter-pill')).toBe(true);
  });

  test('--border-strong stays a divider colour', () => {
    expect(light.get('--border-strong')).toBe('#c3ccd6');
    expect(darkAttr.get('--border-strong')).toBe('#2e3947');
  });

  for (const selector of [
    '.col-filter',
    '.group-select',
    '.mb-search',
    '.filter-field',
    '.pagination-size select',
  ]) {
    test(`${selector} draws its border from the token`, () => {
      expect(usesToken(css, selector)).toBe(true);
    });
  }

  test('#timezone-select on the Settings page draws its border from the token', () => {
    expect(usesToken(display, '#timezone-select')).toBe(true);
  });

  for (const [selector, source] of [
    ['.field input', settings],
    ['.entry-form input', cardStyles],
    ['.rename-row input', passkeys],
    ['#token-form select', integrations],
  ]) {
    test(`${selector} on the Settings page draws its border from the token`, () => {
      expect(usesToken(source, selector)).toBe(true);
    });
  }

  test('the Issues regex field draws its border from the token', () => {
    expect(usesToken(css, '.text-filter input[type="text"]')).toBe(true);
  });
});

// The hover colours of #8251, from the same tokens the stylesheet mixes them
// from. color-mix(in srgb) of two opaque colours is a per-channel blend, so the
// ratio can be worked out here: 4.5:1 for the text on each (WCAG 1.4.3).
// https://www.w3.org/TR/WCAG22/#contrast-minimum
type Theme = Map<string, string>;
function colour(theme: Theme, value: string): number[] {
  const ref = value.match(/^var\((--[\w-]+)\)$/);
  if (ref) {
    const next = theme.get(ref[1]);
    if (!next) throw new Error(`${ref[1]} is not defined`);
    return colour(theme, next);
  }
  const hex =
    value.length === 4
      ? [...value.slice(1)].map((c) => c + c).join('')
      : value.slice(1);
  if (!/^[0-9a-f]{6}$/i.test(hex))
    throw new Error(`not a hex colour: ${value}`);
  const n = Number.parseInt(hex, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
const hexOf = (rgb: number[]) =>
  `#${rgb.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')}`;
// `pct` of a, the rest b.
const mix = (a: number[], pct: number, b: number[]) =>
  a.map((v, i) => (v * pct) / 100 + (b[i] * (100 - pct)) / 100);

describe('hover colours (#8251)', () => {
  test('the stylesheet mixes them as the ticket says', () => {
    expect(css).toMatch(
      /--row-action-fill:\s*color-mix\(in srgb, var\(--accent\) 82%, var\(--ink\)\)/,
    );
    expect(css).toMatch(
      /background:\s*color-mix\(in srgb, var\(--accent\) 22%, var\(--surface\)\)/,
    );
  });

  for (const [name, theme] of themes) {
    const t = (token: string) => colour(theme, `var(${token})`);
    const read = (label: string, fg: number[], bg: number[]) =>
      expect(ratio(hexOf(fg), hexOf(bg)), label).toBeGreaterThanOrEqual(4.5);

    test(`a filled action keeps 4.5:1 once darkened toward --ink in the ${name} theme`, () => {
      read('Merge', t('--accent-ink'), mix(t('--accent'), 82, t('--ink')));
    });

    test(`the bulk buttons keep 4.5:1 on their 22% tint in the ${name} theme`, () => {
      read(
        'Update all',
        t('--accent-text'),
        mix(t('--accent'), 22, t('--surface')),
      );
    });
  }

  test('fails when the text is unreadable on a hover colour', () => {
    const bad = new Map(light).set('--accent-text', '#ffffff');

    expect(
      ratio(
        hexOf(colour(bad, 'var(--accent-text)')),
        hexOf(
          mix(colour(bad, 'var(--accent)'), 22, colour(bad, 'var(--surface)')),
        ),
      ),
    ).toBeLessThan(4.5);
  });
});
