import { describe, expect, test } from 'bun:test';
import { findControls, parseTable, problems } from './check-control-roles';

const svelte = (markup: string) => findControls(markup, 'lib/A.svelte');
const row = (cells: string) => parseTable(`| ${cells} |`);

describe('findControls', () => {
  test('keys a button by file, element and classes', () => {
    expect(
      svelte('<button type="button" class="row-action  confirm">Go</button>'),
    ).toEqual(['lib/A.svelte · button · row-action confirm']);
  });

  test('finds switches, fields that press and links drawn as buttons', () => {
    const found = svelte(
      '<div role="switch"></div><input type="checkbox" /><a class="btn" href="/">Go</a><a href="/x">prose</a>',
    );
    expect(found).toEqual([
      'lib/A.svelte · div[switch] · -',
      'lib/A.svelte · input · -',
      'lib/A.svelte · a · btn',
    ]);
  });

  test('finds the buttons a module builds', () => {
    expect(
      findControls(
        "buttonEl(\n  'row-action', x); node('button', 'row-action close'); document.createElement('button');",
        'lib/a.ts',
      ),
    ).toEqual([
      'lib/a.ts · button · row-action',
      'lib/a.ts · button · row-action close',
      'lib/a.ts · button · createElement',
    ]);
  });
});

describe('findControls in feedback-style helpers', () => {
  const built = (source: string) => findControls(source, 'lib/a.ts');

  test("finds a local button() helper's buttons, however the call wraps", () => {
    expect(
      built(
        "function button(className: string) {}\nconst retry = button(\n  'row-action row-action-outlined', verb);\nbutton('feedback-link', 'Retry');",
      ),
    ).toEqual([
      'lib/a.ts · button · row-action row-action-outlined',
      'lib/a.ts · button · feedback-link',
    ]);
  });

  test("leaves a button() that doesn't take classes first", () => {
    expect(
      built("function button(kind: Kind) {}\nbutton('rebase', state);"),
    ).toEqual([]);
  });

  test('finds the links drawn as buttons, and leaves prose links', () => {
    expect(
      built(
        "node(\n  'a',\n  'row-action row-feedback-open',\n  'Open');\nnode('a', 'repo-name', x);",
      ),
    ).toEqual(['lib/a.ts · a · row-action row-feedback-open']);
  });

  test("finds the classes a caller hands copyButton, not the helper's signature", () => {
    expect(
      built(
        "copyButton(\n  entry.details,\n  'row-action row-feedback-copy',\n);\nexport function copyButton(details: D, className: string) {}",
      ),
    ).toEqual(['lib/a.ts · button · row-action row-feedback-copy']);
  });
});

describe('parseTable', () => {
  test('reads a class written with a backtick from a doubled code span', () => {
    expect(
      parseTable(
        '| lib/A.svelte | button | `` {on ? `x` : y} `` | primary | solid |',
      ),
    ).toEqual([
      {
        key: 'lib/A.svelte · button · {on ? `x` : y}',
        role: 'primary',
        treatment: 'solid',
      },
    ]);
  });
});

describe('problems', () => {
  const found = ['lib/A.svelte · button · btn'];

  test('none when every control has a row', () => {
    expect(
      problems(found, row('lib/A.svelte | button | btn | primary | solid')),
    ).toEqual([]);
  });

  test('names a control with no row, and a row with no control', () => {
    expect(
      problems(found, row('lib/B.svelte | button | btn | primary | solid')),
    ).toEqual([
      'no row for: lib/A.svelte · button · btn',
      'row for a control that is gone: lib/B.svelte · button · btn',
    ]);
  });

  test('only a primary action is solid', () => {
    expect(
      problems(found, row('lib/A.svelte | button | btn | secondary | solid')),
    ).toEqual(['lib/A.svelte · button · btn: only a primary action is solid']);
  });

  test('refuses a role or treatment it does not know', () => {
    expect(
      problems(found, row('lib/A.svelte | button | btn | loud | neon')),
    ).toEqual([
      'lib/A.svelte · button · btn: unknown role "loud"',
      'lib/A.svelte · button · btn: unknown treatment "neon"',
    ]);
  });

  test('reads a pipe inside a cell', () => {
    expect(
      row('lib/A.svelte | button | {a \\|\\| b} | field | native')[0].key,
    ).toBe('lib/A.svelte · button · {a || b}');
  });
});
