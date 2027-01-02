/// <reference types="bun" />
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import {
  type ClosingIssue,
  closingDialogName,
  closingDialogText,
  closingFold,
  closingPillClass,
  closingPillId,
  closingPillName,
  closingPillText,
  closingPillTitle,
  closingRow,
  findAddressedIssue,
  missingIssueNote,
  parseIssueAddress,
} from './closing-issues';
import { resetForgeCapabilities } from './data/forges';
import { teachShippedForges } from './data/forges-fixture';

beforeEach(teachShippedForges);
afterEach(resetForgeCapabilities);

// The pull request row's pills and the address that opens an issue's pop-up.
// The server decides which issues a pull request closes and builds each
// address, so this only words and reads them. The page wiring is
// closing-issues.spec.ts.

const issue = (overrides: Partial<ClosingIssue> = {}): ClosingIssue => ({
  repo: 'alrayyes/app',
  number: 12,
  url: 'https://github.com/alrayyes/app/issues/12',
  pageUrl: '/issues.html?issue=github/alrayyes/app/12',
  state: 'unknown',
  ...overrides,
});

describe('closingPillText', () => {
  test('is the bare number for the pull request own repo, ignoring case', () => {
    expect(closingPillText(issue(), 'alrayyes/app')).toBe('Closes #12');
    expect(closingPillText(issue(), 'Alrayyes/App')).toBe('Closes #12');
  });

  test('names the repo when the issue is in another one', () => {
    expect(
      closingPillText(issue({ repo: 'alrayyes/lib' }), 'alrayyes/app'),
    ).toBe('Closes alrayyes/lib#12');
  });
});

describe('the refs relation', () => {
  const ref = (overrides: Partial<ClosingIssue> = {}) =>
    issue({ relation: 'refs', ...overrides });

  test('is worded Refs, not Closes, from the relation the server sent', () => {
    expect(closingPillText(ref(), 'alrayyes/app')).toBe('Refs #12');
    expect(closingPillText(issue({ relation: 'closes' }), 'alrayyes/app')).toBe(
      'Closes #12',
    );
  });

  test('names the repo for another one, like a closing pill', () => {
    expect(closingPillText(ref({ repo: 'alrayyes/lib' }), 'alrayyes/app')).toBe(
      'Refs alrayyes/lib#12',
    );
  });

  test('the name contains the visible text and says it opens the issue', () => {
    expect(closingPillName(ref(), 'alrayyes/app')).toBe(
      'Refs #12, references, does not close, opens the issue',
    );
  });

  test('a refs pill says in its tooltip that it does not close the issue', () => {
    expect(closingPillTitle(ref())).toBe(
      'References the issue, does not close it',
    );
    expect(closingPillTitle(issue())).toBe('Closes the issue when it merges');
  });

  test('a known title leads the tooltip, then what the pill does', () => {
    expect(closingPillTitle(ref({ title: 'Show titles' }))).toBe(
      'Show titles\nReferences the issue, does not close it',
    );
    expect(closingPillTitle(issue({ title: 'Show titles' }))).toBe(
      'Show titles\nCloses the issue when it merges',
    );
  });

  test('an unknown title leaves the tooltip as it was', () => {
    expect(closingPillTitle(issue({ title: '' }))).toBe(
      'Closes the issue when it merges',
    );
  });

  test('a pill id differs from the closing one for the same number', () => {
    expect(closingPillId('github:a/b#1', ref())).not.toBe(
      closingPillId('github:a/b#1', issue()),
    );
  });
});

describe('closingPillClass', () => {
  test('keeps a refs pill apart from a closes one', () => {
    expect(closingPillClass(issue({ relation: 'closes' }))).toBe(
      'linked-pr closing-issue',
    );
    expect(closingPillClass(issue())).toBe('linked-pr closing-issue');
    expect(closingPillClass(issue({ relation: 'refs' }))).toBe(
      'linked-pr refs-issue',
    );
  });
});

describe('closingPillName', () => {
  test('contains the visible text (WCAG 2.5.3)', () => {
    const text = closingPillText(issue(), 'alrayyes/app');
    expect(closingPillName(issue(), 'alrayyes/app')).toContain(text);
  });
});

describe('parseIssueAddress', () => {
  test('reads the form the server writes', () => {
    expect(parseIssueAddress('?issue=github/alrayyes/app/12')).toEqual({
      forge: 'github',
      repo: 'alrayyes/app',
      number: 12,
    });
    expect(parseIssueAddress('?issue=forgejo/Ryan/Hush/3')?.forge).toBe(
      'forgejo',
    );
  });

  test.each([
    '',
    '?issue=',
    '?issue=github/alrayyes/app',
    '?issue=gitlab/alrayyes/app/12',
    '?issue=github/alrayyes/app/x',
    '?issue=github/alrayyes/app/12abc',
    '?issue=github/alrayyes/app/-1',
    '?issue=github/alrayyes/app/1.5',
    '?issue=github/alrayyes/app/12/extra',
    '?issue=github/alrayyes/app/sub/12',
    '?issue=evil/alrayyes/app/12',
    '?issue=GitHub/alrayyes/app/12',
    '?issue=github/alrayyes/app/0',
    '?issue=github//app/12',
    '?pr=github/alrayyes/app/12',
  ])('opens nothing for %p', (search) => {
    expect(parseIssueAddress(search)).toBeNull();
  });
});

describe('findAddressedIssue', () => {
  const listed = [
    { forge: 'forgejo', repo: 'Ryan/Hush', number: 3 },
    { forge: 'github', repo: 'alrayyes/app', number: 3 },
    { forge: 'github', repo: 'alrayyes/app', number: 12 },
  ];

  test('matches the repo ignoring case, as Forgejo lowercases closing references', () => {
    expect(
      findAddressedIssue(listed, {
        forge: 'forgejo',
        repo: 'ryan/hush',
        number: 3,
      }),
    ).toBe(listed[0]);
  });

  test('needs the same forge and number', () => {
    expect(
      findAddressedIssue(listed, {
        forge: 'github',
        repo: 'ryan/hush',
        number: 3,
      }),
    ).toBeUndefined();
    expect(
      findAddressedIssue(listed, {
        forge: 'github',
        repo: 'alrayyes/app',
        number: 99,
      }),
    ).toBeUndefined();
  });
});

describe('missingIssueNote', () => {
  test('names the issue and the reasons it may be absent', () => {
    const note = missingIssueNote({
      forge: 'github',
      repo: 'alrayyes/app',
      number: 12,
    });
    expect(note).toContain('alrayyes/app #12');
    expect(note).toContain('not open any more');
  });
});

describe('closingPillId', () => {
  test('is a safe id that differs per issue and per pull request', () => {
    const id = closingPillId('github/alrayyes/app/1', issue());
    expect(id).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(id).not.toBe(
      closingPillId('github/alrayyes/app/1', issue({ number: 13 })),
    );
    expect(id).not.toBe(closingPillId('github/alrayyes/app/2', issue()));
  });

  test('repositories that differ only in punctuation get their own ids', () => {
    const ids = ['o/r.js', 'o/r-js', 'o/r_js'].map((repo) =>
      closingPillId('github:o/app#1', issue({ repo })),
    );
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe('the forges an issue address accepts', () => {
  test('a link opens before the first read, which cannot name the forges yet', async () => {
    const { resetForgeCapabilities } = await import('./data/forges');
    resetForgeCapabilities();

    expect(parseIssueAddress('?issue=github/o/r/1')).toEqual({
      forge: 'github',
      repo: 'o/r',
      number: 1,
    });
    expect(parseIssueAddress('?issue=Not%20A%20Forge/o/r/1')).toBeNull();
  });

  test('a forge the server registered is accepted, one it never named is not', async () => {
    const { registerForgeCapabilities, resetForgeCapabilities } = await import(
      './data/forges'
    );
    try {
      expect(parseIssueAddress('?issue=gitea/o/r/1')).toBeNull();
      registerForgeCapabilities([{ forge: 'gitea' }]);
      expect(parseIssueAddress('?issue=gitea/o/r/1')).toEqual({
        forge: 'gitea',
        repo: 'o/r',
        number: 1,
      });
    } finally {
      resetForgeCapabilities();
    }
  });
});

// In a dialog the pill sits under a row label that says the relation, so its
// text is the bare number and its name leads with the relation (#4220).
describe('the pill in the Related band', () => {
  test('shows the bare number, with the repo when it is another one', () => {
    expect(closingDialogText(issue(), 'alrayyes/app')).toBe('#12');
    expect(
      closingDialogText(issue({ repo: 'alrayyes/lib' }), 'alrayyes/app'),
    ).toBe('alrayyes/lib#12');
  });

  test('names the relation first and contains the visible text', () => {
    expect(closingDialogName(issue(), 'alrayyes/app')).toBe(
      'Closes: #12, opens the issue',
    );
    expect(closingDialogName(issue({ relation: 'refs' }), 'alrayyes/app')).toBe(
      'Refs: #12, does not close, opens the issue',
    );
    expect(
      closingDialogName(issue({ repo: 'alrayyes/lib' }), 'alrayyes/app'),
    ).toBe('Closes: alrayyes/lib#12, opens the issue');
  });
});

describe('a closed issue', () => {
  const closed = (overrides: Partial<ClosingIssue> = {}) =>
    issue({ state: 'closed', ...overrides });

  test('says closed in the row pill name, after the text it contains', () => {
    expect(closingPillName(closed(), 'alrayyes/app')).toBe(
      'Closes #12, closed, opens the issue',
    );
    expect(closingPillName(closed({ relation: 'refs' }), 'alrayyes/app')).toBe(
      'Refs #12, closed, references, does not close, opens the issue',
    );
  });

  test('says closed in the band pill name', () => {
    expect(closingDialogName(closed(), 'alrayyes/app')).toBe(
      'Closes: #12, closed, opens the issue',
    );
    expect(closingDialogName(closed(), 'alrayyes/app', true)).toBe(
      'Closes: #12, closed, opens on the forge in a new tab',
    );
  });

  test('draws the row pill struck with a visible closed cue', () => {
    const pill = closingRow('k', 'alrayyes/app', [closed()]).pill(closed());
    expect(pill.closed).toBe('closed');
    expect(pill.text).toBe('#12');
  });

  test('draws the band pill struck with a visible closed cue', () => {
    const fold = closingFold('k', 'alrayyes/app', [closed()]);
    expect(fold?.pills[0].closed).toBe('closed');
  });
});

describe('an open or unknown issue', () => {
  test.each(['open', 'unknown'] as const)('%s is drawn plain', (state) => {
    const it = issue({ state });
    const pill = closingRow('k', 'alrayyes/app', [it]).pill(it);
    expect(pill.closed).toBeUndefined();
    expect(pill.name).toBe('Closes #12, opens the issue');
    expect(
      closingFold('k', 'alrayyes/app', [it])?.pills[0].closed,
    ).toBeUndefined();
    expect(closingDialogName(it, 'alrayyes/app')).toBe(
      'Closes: #12, opens the issue',
    );
  });
});
