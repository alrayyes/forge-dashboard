/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import {
  type ClosingIssue,
  closingDialogName,
  closingFold,
  closingRow,
} from './closing-issues';
import type { PillFold } from './ui/pill-model';

// A closing or refs pill in a dialog for an issue in a repository the
// dashboard does not track links to the forge in a new tab, so a click leaves
// the dialog open (#4461). The page wiring is
// dashboard-foreign-relation-pill.component.ts.

const issue = (over: Partial<ClosingIssue> = {}): ClosingIssue => ({
  repo: 'alrayyes/other',
  number: 12,
  url: 'https://example.com/alrayyes/other/issues/12',
  pageUrl: '/issues.html?issue=github/alrayyes/other/12',
  state: 'unknown',
  ...over,
});
const untracked = (repo: string) => repo === 'alrayyes/other';

// The pill, and the events it listens for once it is in the page.
const pillOf = (
  i: ClosingIssue,
  foreign: ((repo: string) => boolean) | undefined,
) => {
  const fold = closingFold(
    'k',
    'alrayyes/app',
    [i],
    () => {},
    foreign,
  ) as PillFold;
  const pill = fold.pills[0];
  const listens: string[] = [];
  pill.wire?.({
    addEventListener: (name: string) => listens.push(name),
  } as unknown as HTMLAnchorElement);
  return { ...pill, listens };
};

describe('a closing pill in a dialog for an untracked repository', () => {
  test('links to the forge in a new tab and says so in its name', () => {
    const pill = pillOf(issue(), untracked);
    expect(pill.href).toBe('https://example.com/alrayyes/other/issues/12');
    expect(pill.newTab).toBe(true);
    expect(pill.name).toBe(
      'Closes: alrayyes/other#12, opens on the forge in a new tab',
    );
  });

  test('does not hand a plain click to the dialog', () => {
    expect(pillOf(issue(), untracked).listens).toEqual([]);
  });

  test('a tracked repository keeps the page address and the follow', () => {
    const pill = pillOf(issue({ repo: 'alrayyes/app' }), untracked);
    expect(pill.href).toBe('/issues.html?issue=github/alrayyes/other/12');
    expect(pill.newTab).toBe(false);
    expect(pill.listens).toEqual(['click']);
    expect(pill.name).toBe('Closes: #12, opens the issue');
  });

  test('no predicate leaves every pill as it was', () => {
    const pill = pillOf(issue(), undefined);
    expect(pill.newTab).toBe(false);
    expect(pill.listens).toEqual(['click']);
  });

  test('a row outside a dialog is left as it is', () => {
    const pill = closingRow('k', 'alrayyes/app', [issue()]).pill(issue());
    expect('href' in pill).toBe(false);
    expect(pill.name).toBe('Closes alrayyes/other#12, opens the issue');
  });
});

describe('closingDialogName for an external pill', () => {
  test('says where the pill goes, for a close and for a ref', () => {
    expect(closingDialogName(issue(), 'alrayyes/app', true)).toBe(
      'Closes: alrayyes/other#12, opens on the forge in a new tab',
    );
    expect(
      closingDialogName(issue({ relation: 'refs' }), 'alrayyes/app', true),
    ).toBe(
      'Refs: alrayyes/other#12, does not close, opens on the forge in a new tab',
    );
    expect(closingDialogName(issue(), 'alrayyes/app')).toBe(
      'Closes: alrayyes/other#12, opens the issue',
    );
  });
});

describe('a closing pill on a tracked repository in the Related band', () => {
  const followed: ClosingIssue[] = [];
  const click = (over: Partial<MouseEvent>) => {
    let fire: (event: unknown) => void = () => {};
    const i = issue({ repo: 'alrayyes/app' });
    const fold = closingFold(
      'k',
      'alrayyes/app',
      [i],
      (x) => followed.push(x),
      untracked,
    ) as PillFold;
    fold.pills[0].wire?.({
      addEventListener: (_n: string, fn: (event: unknown) => void) => {
        fire = fn;
      },
    } as unknown as HTMLAnchorElement);
    let prevented = false;
    fire({ button: 0, preventDefault: () => (prevented = true), ...over });
    return { prevented, i };
  };

  test('hands a plain click over once and keeps the browser off it', () => {
    followed.length = 0;
    const { prevented, i } = click({});
    expect(prevented).toBe(true);
    expect(followed).toEqual([i]);
  });

  test.each([{ button: 1 }, { ctrlKey: true }, { shiftKey: true }])(
    'leaves %o to the browser',
    (over) => {
      followed.length = 0;
      expect(click(over).prevented).toBe(false);
      expect(followed).toEqual([]);
    },
  );
});
