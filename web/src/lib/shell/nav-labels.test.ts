/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import {
  headerLabel,
  headerTitle,
  pillMarkers,
  pillParts,
  showTotal,
  tabLabel,
  viewTabName,
} from './nav-labels';

// What assistive tech hears for a nav item with counts, with no browser. The
// layout feeds every nav item through these two functions, so the wording for
// each combination of counts is proved here rather than once per page.
// https://github.com/alrayyes/forge-dashboard/issues/1502

const MIXED = { total: 15, failed: 2, running: 3, passed: 10 };

describe('headerLabel', () => {
  test('leads with the numbers as drawn (WCAG 2.5.3), then the page, the total, then failing, passing, running', () => {
    expect(headerLabel('Pull requests', MIXED)).toBe(
      '15 2 10 3, Pull requests, 15 total, 2 failing, 10 passing, 3 running',
    );
  });

  test('never speaks a zero', () => {
    expect(
      headerLabel('Pull requests', {
        total: 8,
        failed: 0,
        running: 0,
        passed: 8,
      }),
    ).toBe('8, Pull requests, 8 passing');
    expect(
      headerLabel('Releases', { total: 6, failed: 0, running: 6, passed: 0 }),
    ).toBe('6, Releases, 6 running');
    expect(
      headerLabel('Bots', { total: 4, failed: 1, running: 0, passed: 0 }),
    ).toBe('4 1, Bots, 4 total, 1 failing');
  });

  test('a count with only failed and total (Branches, Issues) omits the rest', () => {
    expect(headerLabel('Branches', { total: 12, failed: 3 })).toBe(
      '12 3, Branches, 12 total, 3 failing',
    );
    expect(headerLabel('Issues', { total: 9, failed: 0 })).toBe(
      '9, Issues, 9 total',
    );
  });

  test('names the branches without a pipeline last, and never as zero (#1531)', () => {
    expect(
      headerLabel('Branches', {
        total: 7,
        failed: 2,
        running: 1,
        passed: 3,
        none: 1,
      }),
    ).toBe(
      '7 2 3 1 1, Branches, 7 total, 2 failing, 3 passing, 1 running, 1 without a pipeline',
    );
    expect(
      headerLabel('Branches', {
        total: 3,
        failed: 0,
        running: 0,
        passed: 3,
        none: 0,
      }),
    ).toBe('3, Branches, 3 passing');
  });

  test('names the branches waiting for approval after the running ones, so the parts add up (#2024)', () => {
    expect(
      headerLabel('Branches', {
        total: 8,
        failed: 0,
        running: 4,
        passed: 3,
        none: 0,
        awaitingApproval: 1,
      }),
    ).toBe(
      '8 3 4 1, Branches, 8 total, 3 passing, 4 running, 1 waiting for approval',
    );
  });

  test('names the branches with an unknown job after the held ones, so the parts add up (#4063)', () => {
    expect(
      headerLabel('Branches', {
        total: 6,
        failed: 0,
        running: 1,
        passed: 3,
        awaitingApproval: 1,
        unknown: 1,
      }),
    ).toBe(
      '6 3 1 1 1, Branches, 6 total, 3 passing, 1 running, 1 waiting for approval, 1 unknown',
    );
  });

  test('names the pull requests without checks last, so the parts add up (#3241)', () => {
    expect(
      headerLabel('Bots', {
        total: 3,
        failed: 1,
        passed: 1,
        running: 0,
        noChecks: 1,
      }),
    ).toBe('3 1 1 1, Bots, 3 total, 1 failing, 1 passing, 1 without checks');
    expect(
      tabLabel('Bots', { total: 3, failed: 1, passed: 1, noChecks: 1 }),
    ).toBe('3 1 1 1 Bots, 1 failing, 1 passing, 1 without checks');
  });

  test('large numbers are named whole', () => {
    expect(
      headerLabel('Pull requests', {
        total: 1204,
        failed: 18,
        running: 85,
        passed: 1100,
      }),
    ).toBe(
      '1204 18 1100 85, Pull requests, 1204 total, 18 failing, 1100 passing, 85 running',
    );
  });

  test('is just the page with no count or an empty one', () => {
    expect(headerLabel('Issues', null)).toBe('Issues');
    expect(
      headerLabel('Issues', { total: 0, failed: 0, running: 0, passed: 0 }),
    ).toBe('Issues');
  });
});

describe('the total, when it only repeats the one count', () => {
  test('showTotal is false only for one non-zero category that equals the total', () => {
    expect(showTotal({ total: 2, failed: 0, running: 2 })).toBe(false);
    expect(showTotal({ total: 7, failed: 7 })).toBe(false);
    expect(showTotal({ total: 5, failed: 0, passed: 3 })).toBe(true);
    expect(showTotal({ total: 4, failed: 2, running: 2 })).toBe(true);
    expect(showTotal({ total: 9, failed: 0 })).toBe(true);
  });

  test('the names leave the total out of the numbers and the words alike', () => {
    const only = { total: 2, failed: 0, passed: 0, running: 2 };
    expect(headerLabel('Pull requests', only)).toBe(
      '2, Pull requests, 2 running',
    );
    expect(tabLabel('PRs', only)).toBe('2 PRs, 2 running');
  });

  test('two categories and a category below the total keep it', () => {
    const two = { total: 4, failed: 2, passed: 0, running: 2 };
    expect(headerLabel('Pull requests', two)).toBe(
      '4 2 2, Pull requests, 4 total, 2 failing, 2 running',
    );
    expect(tabLabel('PRs', two)).toBe('4 2 2 PRs, 2 failing, 2 running');
    const below = { total: 5, failed: 0, passed: 3, running: 0 };
    expect(headerLabel('Pull requests', below)).toBe(
      '5 3, Pull requests, 5 total, 3 passing',
    );
    expect(tabLabel('PRs', below)).toBe('5 3 PRs, 3 passing');
  });
});

describe('tabLabel', () => {
  test('puts the total before the tab word, then the states in the same order', () => {
    expect(tabLabel('PRs', MIXED)).toBe(
      '15 2 10 3 PRs, 2 failing, 10 passing, 3 running',
    );
    expect(
      tabLabel('Branches', { total: 7, failed: 2, running: 1, passed: 4 }),
    ).toBe('7 2 4 1 Branches, 2 failing, 4 passing, 1 running');
  });

  test('the tab says the branches without a pipeline in the same words (#1531)', () => {
    expect(
      tabLabel('Branches', {
        total: 7,
        failed: 2,
        running: 1,
        passed: 3,
        none: 1,
      }),
    ).toBe(
      '7 2 3 1 1 Branches, 2 failing, 3 passing, 1 running, 1 without a pipeline',
    );
  });

  test('never speaks a zero', () => {
    expect(tabLabel('Issues', { total: 9, failed: 0 })).toBe('9 Issues');
    expect(tabLabel('PRs', { total: 27, failed: 5 })).toBe(
      '27 5 PRs, 5 failing',
    );
  });

  test('is just the word with no count or an empty one', () => {
    expect(tabLabel('PRs', null)).toBe('PRs');
    expect(tabLabel('PRs', { total: 0, failed: 0 })).toBe('PRs');
  });
});

// A count when the mask has its bit, so a loop over masks visits every mix.
const ifSet = (mask: number, bit: number, n: number) => (mask & bit ? n : 0);

// The pill, the header name and the tab name all take their counts from
// pillParts, so the order and the zero rule cannot drift between them (#1944).
describe('pillParts', () => {
  // The turning icon says something the number does not, so the name says it
  // too (#8599, WCAG 1.1.1).
  test('says how many of the failing ones are still running', () => {
    expect(
      pillParts({ total: 4, failed: 2, failedRunning: 1 }).map((p) => p.words),
    ).toEqual(['failing (1 still running)']);
  });

  // The turning ring round the queued icon is said too (#9047).
  test('says how many of the queued ones are part way through', () => {
    expect(
      pillParts({ total: 4, failed: 0, queued: 3, queuedStarted: 1 }).map(
        (p) => p.words,
      ),
    ).toEqual(['queued (1 part way through)']);
  });

  test('lists the counts in the order the pill draws them, without the total', () => {
    expect(
      pillParts({ total: 20, failed: 2, passed: 10, running: 3, none: 5 }),
    ).toEqual([
      { kind: 'failed', n: 2, words: 'failing' },
      { kind: 'passed', n: 10, words: 'passing' },
      { kind: 'running', n: 3, words: 'running' },
      { kind: 'none', n: 5, words: 'without a pipeline' },
    ]);
  });

  test('lists the pull requests without checks after the branches without a pipeline (#3241)', () => {
    expect(pillParts({ total: 4, failed: 0, noChecks: 2 })).toEqual([
      { kind: 'noChecks', n: 2, words: 'without checks' },
    ]);
  });

  test('leaves out a zero or a missing count', () => {
    expect(pillParts({ total: 4, failed: 0, running: 1 })).toEqual([
      { kind: 'running', n: 1, words: 'running' },
    ]);
    expect(pillParts({ total: 9, failed: 0 })).toEqual([]);
  });

  test('the names list the numbers in the same order, for every mix of counts', () => {
    for (let mask = 0; mask < 32; mask++) {
      const count = {
        total: 100,
        failed: ifSet(mask, 1, 1),
        passed: ifSet(mask, 2, 2),
        running: ifSet(mask, 4, 3),
        none: ifSet(mask, 8, 4),
        noChecks: ifSet(mask, 16, 5),
      };
      const expected = ['100', ...pillParts(count).map((p) => String(p.n))];
      expect(headerLabel('X', count).split(',')[0]).toBe(expected.join(' '));
      expect(tabLabel('X', count).split(',')[0]).toBe(
        `${expected.join(' ')} X`,
      );
    }
  });

  test('draws cancelled branches after the passing ones, so the parts add up (#3958)', () => {
    const count = { total: 6, failed: 2, passed: 3, cancelled: 1 };
    expect(pillParts(count)).toEqual([
      { kind: 'failed', n: 2, words: 'failing' },
      { kind: 'passed', n: 3, words: 'passing' },
      { kind: 'cancelled', n: 1, words: 'cancelled' },
    ]);
    expect(headerLabel('Branches', count)).toBe(
      '6 2 3 1, Branches, 6 total, 2 failing, 3 passing, 1 cancelled',
    );
    expect(tabLabel('Branches', count)).toBe(
      '6 2 3 1 Branches, 2 failing, 3 passing, 1 cancelled',
    );
  });

  test('draws and speaks nothing extra for zero cancelled (#1439)', () => {
    const count = { total: 5, failed: 2, passed: 3, cancelled: 0 };
    expect(pillParts(count).map((p) => p.kind)).toEqual(['failed', 'passed']);
    expect(headerLabel('Branches', count)).not.toContain('cancelled');
  });

  test('draws cancelled pull requests on Pull requests, Releases and Bots too (#3967)', () => {
    const count = {
      total: 9,
      failed: 2,
      passed: 3,
      cancelled: 2,
      noChecks: 1,
      running: 1,
    };
    expect(pillParts(count).map((p) => [p.kind, p.n])).toEqual([
      ['failed', 2],
      ['passed', 3],
      ['cancelled', 2],
      ['running', 1],
      ['noChecks', 1],
    ]);
    expect(headerLabel('Pull requests', count)).toBe(
      '9 2 3 2 1 1, Pull requests, 9 total, 2 failing, 3 passing, 2 cancelled, 1 running, 1 without checks',
    );
    expect(tabLabel('PRs', count)).toBe(
      '9 2 3 2 1 1 PRs, 2 failing, 3 passing, 2 cancelled, 1 running, 1 without checks',
    );
  });

  test('behind and conflict are not parts, so they are not drawn as numbers (#4656)', () => {
    const count = {
      total: 12,
      failed: 2,
      passed: 7,
      behindBase: 3,
      inConflict: 1,
    };
    expect(pillParts(count)).toEqual([
      { kind: 'failed', n: 2, words: 'failing' },
      { kind: 'passed', n: 7, words: 'passing' },
    ]);
    expect(headerLabel('Bots', count)).toBe(
      '12 2 7, Bots, 12 total, 2 failing, 7 passing, 1 in conflict, 3 behind the base branch',
    );
  });

  test('a pull request held for approval is a part, so the parts add up (#4656)', () => {
    const count = { total: 3, failed: 1, passed: 1, awaitingApproval: 1 };
    expect(pillParts(count).reduce((sum, p) => sum + p.n, 0)).toBe(3);
  });
});

// The two markers on a pill's corner (#4656): facts beside the parts, drawn
// without numbers, so the drawn numbers still add up to the total. The words
// carry the counts, in the same order the markers sit: conflict first.
describe('pillMarkers', () => {
  const BASE = { total: 8, failed: 2, passed: 6 };

  test('is empty when nothing is behind or in conflict, and never lists a zero', () => {
    expect(pillMarkers(BASE)).toEqual([]);
    expect(pillMarkers({ ...BASE, behindBase: 0, inConflict: 0 })).toEqual([]);
  });

  test('puts the conflict marker first when both show', () => {
    expect(
      pillMarkers({ ...BASE, behindBase: 1, inConflict: 3 }).map((m) => m.kind),
    ).toEqual(['conflict', 'behind']);
  });

  test('carries each count and its words', () => {
    expect(pillMarkers({ ...BASE, behindBase: 2 })).toEqual([
      { kind: 'behind', n: 2, words: 'behind the base branch' },
    ]);
    expect(pillMarkers({ ...BASE, inConflict: 1 })).toEqual([
      { kind: 'conflict', n: 1, words: 'in conflict' },
    ]);
  });

  test('puts the leaked secret key before the others (#8044)', () => {
    expect(
      pillMarkers({ ...BASE, leakedSecrets: 2, inConflict: 1 }).map(
        (m) => m.kind,
      ),
    ).toEqual(['secret', 'conflict']);
  });

  test('says one leaked secret and several, and never lists none', () => {
    expect(pillMarkers({ ...BASE, leakedSecrets: 1 })).toEqual([
      { kind: 'secret', n: 1, words: 'leaked secret' },
    ]);
    expect(pillMarkers({ ...BASE, leakedSecrets: 3 })[0].words).toBe(
      'leaked secrets',
    );
    expect(pillMarkers({ ...BASE, leakedSecrets: 0 })).toEqual([]);
  });

  test('the names say the leaked secrets and the drawn numbers do not change', () => {
    const count = { ...BASE, leakedSecrets: 2 };
    expect(headerLabel('Branches', count)).toBe(
      '8 2 6, Branches, 8 total, 2 failing, 6 passing, 2 leaked secrets',
    );
    expect(tabLabel('Branches', count)).toBe(
      '8 2 6 Branches, 2 failing, 6 passing, 2 leaked secrets',
    );
  });

  test('never changes the numbers the pill draws', () => {
    const plain = headerLabel('Bots', BASE);
    const marked = headerLabel('Bots', { ...BASE, behindBase: 1 });
    expect(marked.startsWith('8 2 6, Bots')).toBe(true);
    expect(plain.startsWith('8 2 6, Bots')).toBe(true);
  });
});

describe('the counts in words for the markers', () => {
  const BOTS = { total: 8, failed: 2, passed: 6, behindBase: 1, inConflict: 1 };

  test('the header name says them after the parts', () => {
    expect(headerLabel('Bots', BOTS)).toBe(
      '8 2 6, Bots, 8 total, 2 failing, 6 passing, 1 in conflict, 1 behind the base branch',
    );
  });

  test('the tab name says them too', () => {
    expect(tabLabel('Bots', BOTS)).toBe(
      '8 2 6 Bots, 2 failing, 6 passing, 1 in conflict, 1 behind the base branch',
    );
  });

  test('a single marker is said alone', () => {
    expect(
      headerLabel('Releases', {
        total: 3,
        failed: 0,
        passed: 3,
        inConflict: 2,
      }),
    ).toBe('3, Releases, 3 passing, 2 in conflict');
  });

  test('the tooltip is the name without the drawn numbers', () => {
    expect(headerTitle('Bots', BOTS)).toBe(
      'Bots, 8 total, 2 failing, 6 passing, 1 in conflict, 1 behind the base branch',
    );
    expect(headerTitle('Bots', null)).toBe('Bots');
    expect(headerTitle('Bots', { total: 0, failed: 0 })).toBe('Bots');
  });
});

describe('viewTabName', () => {
  test('says the word, the numbers as drawn, then each count in words', () => {
    expect(
      viewTabName('Scheduled runs', {
        total: 5,
        failed: 1,
        running: 1,
        queued: 1,
        missed: 1,
        turnedOff: 1,
      }),
    ).toBe(
      'Scheduled runs 1 1 1 1 1, 1 failing, 1 running, 1 queued, 1 missed, 1 turned off',
    );
  });

  test('is the word alone with nothing to count', () => {
    expect(viewTabName('Deployments', null)).toBe('Deployments');
  });
});
