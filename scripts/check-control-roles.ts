#!/usr/bin/env bun
// Every control the app draws has a row in docs/design/control-roles.md saying
// what it is for and how it looks, and only a primary action may be solid accent
// (#6851). A new control, route or pop-up fails here until it has a row.
//
// Controls are read from the source, so a page needs no registering: buttons,
// switches, tabs, menu items, fields that press, disclosures and links drawn as
// buttons in the .svelte files, and the buttons the TypeScript modules build.
// The stylesheet isn't read: "solid" is what a row says it is.

import { readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const { parse } = createRequire(
  new URL('../web/package.json', import.meta.url),
)('svelte/compiler');

const TABLE = 'docs/design/control-roles.md';
const ROLES = [
  'primary',
  'secondary',
  'destructive',
  'selection',
  'navigation',
  'disclosure',
  'toggle',
  'field',
  'link',
];
const TREATMENTS = [
  'solid',
  'outlined',
  'tint',
  'quiet',
  'danger',
  'switch',
  'native',
  'chip',
];

const INPUTS = /^(submit|button|checkbox|radio)$/;
const WIDGETS =
  /^(switch|tab|radio|button|menuitem|menuitemradio|menuitemcheckbox|option|checkbox)$/;
const BUTTON_LINK = /btn|action|primary|button|toggle|nav|link/;
// What a module builds: an element helper (buttonEl, node, el), a local
// button(classes, ...) helper, the classes handed to copyButton, or a bare
// createElement. The first group is the element, the second the classes.
const BUILT =
  /(?:\bbuttonEl\(|(?<![.\w])button\(|\bcopyButton\(\s*[\w.]+,|(?:\bnode|\bel)(?:<[^>]*>)?\(\s*'(button|a)',)\s*'([^']*)'|createElement\('button'\)/g;

type Node = {
  type?: string;
  name?: string;
  start: number;
  end: number;
  attributes: { type: string; name?: string; start: number; end: number }[];
};

const key = (file: string, element: string, classes: string) =>
  `${file} · ${element} · ${classes}`;

// An attribute as written, without its name and quotes.
function written(node: Node, name: string, source: string): string | undefined {
  const attr = node.attributes.find(
    (a) => a.type === 'Attribute' && a.name === name,
  );
  if (!attr) return undefined;
  return source
    .slice(attr.start, attr.end)
    .replace(/^[\w:-]+=/, '')
    .replace(/^"|"$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function controlKey(
  node: Node,
  file: string,
  source: string,
): string | undefined {
  const tag = node.name as string;
  const role = written(node, 'role', source);
  const type = written(node, 'type', source);
  const classes = written(node, 'class', source);
  const is =
    tag === 'button' ||
    tag === 'select' ||
    tag === 'summary' ||
    (tag === 'input' && INPUTS.test(type ?? '')) ||
    WIDGETS.test(role ?? '') ||
    (tag === 'a' && BUTTON_LINK.test(classes ?? ''));
  if (!is) return undefined;
  return key(file, role ? `${tag}[${role}]` : tag, classes || '-');
}

function svelteControls(source: string, file: string): string[] {
  const found: string[] = [];
  const walk = (node: unknown) => {
    if (!node || typeof node !== 'object') return;
    if ((node as Node).type === 'RegularElement') {
      const control = controlKey(node as Node, file, source);
      if (control) found.push(control);
    }
    for (const child of Object.values(node)) walk(child);
  };
  walk(parse(source, { modern: true }).fragment);
  return found;
}

function moduleControls(source: string, file: string): string[] {
  // Some modules' button() takes something else first, so it only counts
  // where the helper says it takes the classes.
  const helper = /function button\(\s*className\b/.test(source);
  return [...source.matchAll(BUILT)].flatMap(
    ([call, element = 'button', classes = 'createElement']) =>
      (element === 'a' && !BUTTON_LINK.test(classes)) ||
      (call.startsWith('button(') && !helper)
        ? []
        : [key(file, element, classes)],
  );
}

export function findControls(source: string, file: string): string[] {
  const found = file.endsWith('.svelte')
    ? svelteControls(source, file)
    : moduleControls(source, file);
  return [...new Set(found)];
}

type Row = { key: string; role: string; treatment: string };

// A table row is File | Element | Classes | Role | Treatment. A pipe inside a
// cell is written \|.
export function parseTable(markdown: string): Row[] {
  return markdown.split('\n').flatMap((line) => {
    const cells = line
      .split(/(?<!\\)\|/)
      .slice(1, -1)
      .map((c) =>
        c
          .trim()
          .replaceAll('\\|', '|')
          .replace(/^`+ ?| ?`+$/g, ''),
      );
    if (cells.length !== 5 || !/\.(svelte|ts)$/.test(cells[0])) return [];
    const [file, element, classes, role, treatment] = cells;
    return [{ key: key(file, element, classes), role, treatment }];
  });
}

function rowProblems({ key: name, role, treatment }: Row): string[] {
  const out: string[] = [];
  if (!ROLES.includes(role)) out.push(`${name}: unknown role "${role}"`);
  if (!TREATMENTS.includes(treatment))
    out.push(`${name}: unknown treatment "${treatment}"`);
  else if (treatment === 'solid' && role !== 'primary')
    out.push(`${name}: only a primary action is solid`);
  return out;
}

export function problems(found: string[], rows: Row[]): string[] {
  const listed = new Set(rows.map((r) => r.key));
  const drawn = new Set(found);
  return [
    ...found.filter((f) => !listed.has(f)).map((f) => `no row for: ${f}`),
    ...rows
      .filter((r) => !drawn.has(r.key))
      .map((r) => `row for a control that is gone: ${r.key}`),
    ...rows.flatMap(rowProblems),
  ];
}

export function appControls(root: string): string[] {
  const src = join(root, 'web/src');
  return ['lib', 'routes']
    .flatMap((dir) =>
      readdirSync(join(src, dir), { recursive: true, encoding: 'utf8' }).map(
        (file) => `${dir}/${file}`,
      ),
    )
    .filter((file) => /\.(svelte|ts)$/.test(file))
    .filter(
      (file) =>
        !/\.(test|component|stories)\.|\.d\.ts$|-fixture|test-helpers/.test(
          file,
        ),
    )
    .sort()
    .flatMap((file) =>
      findControls(readFileSync(join(src, file), 'utf8'), file),
    );
}

if (import.meta.main) {
  const root = fileURLToPath(new URL('..', import.meta.url));
  const found = appControls(root);
  const out = problems(
    found,
    parseTable(readFileSync(join(root, TABLE), 'utf8')),
  );
  for (const line of out) console.error(line);
  if (out.length) {
    console.error(`\nAdd or fix the row in ${TABLE}.`);
    process.exit(1);
  }
  console.log(`${found.length} controls, each with a role`);
}
