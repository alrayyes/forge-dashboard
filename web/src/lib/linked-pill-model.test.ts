/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import {
  type LinkedPullRequest,
  linkedDialogName,
  linkedFold,
  linkedPillId,
  linkedPillName,
  linkedRow,
  type PillCi,
  type PillCiRenderer,
} from './linked-pull-requests';
import type { CiPillDraw } from './ui/ci-pill-model';
import type { PillFold } from './ui/pill-model';

// What a linked pill is named, described by and wired to, on a row and in the
// Related band (#4314, #4385). `bun test` has no DOM: how a model is split
// into nodes is linked-pill-dom.component.ts.
// https://github.com/alrayyes/forge-dashboard/issues/4314

const pr = (overrides: Partial<LinkedPullRequest> = {}): LinkedPullRequest => ({
  forge: 'github',
  repo: 'alrayyes/app',
  number: 12,
  draft: false,
  pageUrl: '/pull-requests.html?pr=github/alrayyes/app/12',
  ci: 'none',
  checks: { passed: 0, running: 0, waiting: 0, failed: 0 },
  awaitingWorkflowApproval: false,
  ...overrides,
});

const noCi = () => null;
const badge = {} as CiPillDraw;
const ci = (): PillCi => ({
  badge,
  label: 'Running',
  said: 'Running. 3 of 5 checks done',
});

type Options = {
  renderCi?: PillCiRenderer;
  onFollow?: (pr: LinkedPullRequest) => void;
  relation?: 'closes' | 'refs' | 'mentions';
  side?: 'issue' | 'issue-outgoing';
  untracked?: (forge: string, repo: string) => boolean;
};

const rowPill = (
  p: LinkedPullRequest,
  { renderCi = noCi, relation }: Options = {},
) => linkedRow('k', 'alrayyes/app', [p], renderCi, relation).pill(p);

const bandPill = (p: LinkedPullRequest, o: Options = {}) =>
  (
    linkedFold(
      'k',
      'alrayyes/app',
      [p],
      o.renderCi,
      o.onFollow,
      o.relation,
      o.side,
      o.untracked,
    ) as PillFold
  ).pills[0];

// The events a band pill listens for, and a way to fire its click.
function wired(p: LinkedPullRequest, o: Options = {}) {
  const pill = bandPill(p, o);
  const listeners: Record<string, (event: unknown) => void> = {};
  pill.wire?.({
    addEventListener: (name: string, fn: (event: unknown) => void) => {
      listeners[name] = fn;
    },
  } as unknown as HTMLAnchorElement);
  return { pill, listeners };
}

describe('linkedPillName for an entry that carries its state', () => {
  test('is exactly the words the pill reads, with no noun before them', () => {
    expect(
      linkedPillName(
        pr({ kind: 'pullRequest', state: 'merged' }),
        'alrayyes/app',
      ),
    ).toBe('closes PR #12 · Merged, closes this issue');
  });

  test('an entry with no state keeps its noun', () => {
    expect(linkedPillName(pr(), 'alrayyes/app')).toBe(
      'closes #12, pull request, closes this issue',
    );
  });
});

describe('a pill that carries a pipeline', () => {
  test('takes the badge and the with-ci class', () => {
    for (const pill of [
      rowPill(pr(), { renderCi: ci }),
      bandPill(pr(), { renderCi: ci }),
    ]) {
      expect(pill.badge).toBe(badge);
      expect(pill.className).toBe('linked-pr with-ci');
    }
  });

  test('a pill with no pipeline has neither badge nor class', () => {
    for (const pill of [
      rowPill(pr()),
      bandPill(pr()),
      bandPill(pr(), { renderCi: noCi }),
    ]) {
      expect(pill.badge).toBeUndefined();
      expect(pill.className).toBe('linked-pr');
    }
  });

  test('each pill hands the renderer its own pull request', () => {
    const list = [pr({ number: 7 }), pr({ number: 8 })];
    const seen: LinkedPullRequest[] = [];
    linkedFold('k', 'alrayyes/app', list, (x) => {
      seen.push(x);
      return null;
    });
    expect(seen).toEqual(list);
  });

  test('the pipeline is in the text of the accessible name', () => {
    expect(rowPill(pr(), { renderCi: ci }).name).toBe(
      linkedPillName(pr(), 'alrayyes/app', ci()),
    );
    expect(bandPill(pr(), { renderCi: ci }).name).toBe(
      linkedDialogName(pr(), 'alrayyes/app', ci()),
    );
  });
});

describe('the name of a pill', () => {
  test('on a row puts the relation after the words', () => {
    expect(rowPill(pr(), { relation: 'refs' }).name).toBe(
      'refs #12, pull request, references, does not close this issue',
    );
    expect(rowPill(pr()).name).toBe(
      'closes #12, pull request, closes this issue',
    );
  });

  test('in the band leads with the relation, and the side is passed on', () => {
    const label = bandPill(pr(), { side: 'issue-outgoing' }).name;
    expect(label).toBe(
      linkedDialogName(pr(), 'alrayyes/app', null, 'closes', 'issue-outgoing'),
    );
    expect(label).not.toBe(linkedPillName(pr(), 'alrayyes/app'));
    expect(bandPill(pr()).name).toBe(
      linkedDialogName(pr(), 'alrayyes/app', null),
    );
  });
});

describe('the address, tip and wiring of a pill', () => {
  test('a band pill links to the page and says in its tooltip what it does', () => {
    const pill = bandPill(pr());
    expect(pill.href).toBe('/pull-requests.html?pr=github/alrayyes/app/12');
    expect(pill.newTab).toBe(false);
    expect(pill.title).toBe('Closes this issue when it merges');
  });

  test('a plain click follows in place when onFollow is given', () => {
    const followed: LinkedPullRequest[] = [];
    const p = pr();
    const { listeners } = wired(p, { onFollow: (x) => followed.push(x) });
    let prevented = false;
    listeners.click({
      button: 0,
      preventDefault: () => (prevented = true),
    });
    expect(prevented).toBe(true);
    expect(followed).toEqual([p]);
  });

  test('a modified click is left to the browser', () => {
    const followed: LinkedPullRequest[] = [];
    const { listeners } = wired(pr(), { onFollow: (x) => followed.push(x) });
    let prevented = false;
    listeners.click({
      button: 0,
      ctrlKey: true,
      metaKey: true,
      preventDefault: () => (prevented = true),
    });
    expect(prevented).toBe(false);
    expect(followed).toEqual([]);
  });

  test('a row pill has the pill id and no address or wiring of its own', () => {
    const p = pr();
    const pill = rowPill(p);
    expect(pill.id).toBe(linkedPillId('k', p));
    expect('href' in pill).toBe(false);
    expect('wire' in pill).toBe(false);
  });

  test('a ref pill has a tip, a closing pill does not', () => {
    const ref = rowPill(pr(), { relation: 'refs' });
    expect(ref.tipped).toBe(true);
    expect(ref.className).toBe('linked-pr refs-pill');
    expect(ref.word).toBe('refs');
    expect(ref.title).toBe('References this issue, does not close it');
    const closes = rowPill(pr());
    expect(closes.tipped).toBe(false);
    expect(closes.word).toBe('closes');
    expect(closes.className).toBe('linked-pr');
  });

  test('a closes pill with a known title has a tip with the title first', () => {
    const p = pr({ title: 'Show titles' });
    for (const pill of [rowPill(p), bandPill(p)]) {
      expect(pill.tipped).toBe(true);
      expect(pill.title).toBe('Show titles\nCloses this issue when it merges');
    }
  });

  test('a ref pill on the outgoing side says so in its title', () => {
    const pill = bandPill(pr(), { relation: 'refs', side: 'issue-outgoing' });
    expect(pill.tipped).toBe(true);
    expect(pill.title).toBe('This issue references this, it does not close it');
  });

  test('a mention pill gets its own class and tooltip, with no tip', () => {
    const pill = bandPill(pr(), { relation: 'mentions' });
    expect(pill.className).toBe('linked-pr mention-pill');
    expect(pill.title).toBe('Mentions this issue, does not close it');
    expect(pill.tipped).toBe(false);
  });

  test('a draft pill carries the draft class', () => {
    expect(rowPill(pr({ draft: true })).className).toBe('linked-pr draft');
  });

  test('no pull requests, no band row', () => {
    expect(linkedFold('k', 'alrayyes/app', [])).toBeNull();
    expect(linkedFold('k', 'alrayyes/app', undefined)).toBeNull();
  });
});

// A pill in a dialog for a pull request in a repository the dashboard does not
// track links to the forge in a new tab, so a click leaves the dialog open
// (#4461). The page wiring is foreign-relation-pill.spec.ts.
describe('a pill for a pull request in an untracked repository', () => {
  const foreign = (over: Partial<LinkedPullRequest> = {}) =>
    pr({
      repo: 'alrayyes/other',
      kind: 'pullRequest',
      state: 'merged',
      url: 'https://example.com/alrayyes/other/pull/12',
      ...over,
    });
  const untracked = (forge: string, repo: string) =>
    forge === 'github' && repo === 'alrayyes/other';
  const inDialog = (p: LinkedPullRequest) =>
    wired(p, { onFollow: () => {}, relation: 'mentions', untracked });
  const page = '/pull-requests.html?pr=github/alrayyes/app/12';

  test('links to the forge in a new tab and says so in its name', () => {
    const { pill } = inDialog(foreign());
    expect(pill.href).toBe('https://example.com/alrayyes/other/pull/12');
    expect(pill.newTab).toBe(true);
    expect(pill.name).toBe(
      'Mentioned by: PR alrayyes/other#12 · Merged, opens on the forge in a new tab',
    );
  });

  test('does not hand a plain click to the dialog', () => {
    expect(Object.keys(inDialog(foreign()).listeners)).toEqual([]);
  });

  test('a tracked repository keeps the page address and the follow', () => {
    const { pill, listeners } = inDialog(foreign({ repo: 'alrayyes/app' }));
    expect(pill.href).toBe(page);
    expect(pill.newTab).toBe(false);
    expect(Object.keys(listeners)).toEqual(['click']);
    expect(pill.name).toBe('Mentioned by: PR #12 · Merged');
  });

  test('is asked about the entry forge as well as its repo', () => {
    expect(inDialog(foreign({ forge: 'forgejo' })).pill.newTab).toBe(false);
  });

  test('an entry with no forge address keeps the page address', () => {
    const { pill } = inDialog(foreign({ url: undefined }));
    expect(pill.href).toBe(page);
    expect(pill.newTab).toBe(false);
  });

  test('an issue keeps opening in the dialog', () => {
    const { pill, listeners } = inDialog(foreign({ kind: 'issue' }));
    expect(pill.newTab).toBe(false);
    expect(Object.keys(listeners)).toEqual(['click']);
  });

  test('a board row is left as it is', () => {
    const pill = rowPill(foreign());
    expect('href' in pill).toBe(false);
    expect(pill.name).not.toContain('new tab');
  });
});

describe('linkedDialogName for an external pill', () => {
  test('adds where the pill goes, and only then', () => {
    const p = pr({ repo: 'alrayyes/other' });
    expect(linkedDialogName(p, 'alrayyes/app', null, 'refs', 'issue')).toBe(
      'Referenced by: Pull request alrayyes/other#12',
    );
    expect(
      linkedDialogName(p, 'alrayyes/app', null, 'refs', 'issue', true),
    ).toBe(
      'Referenced by: Pull request alrayyes/other#12, opens on the forge in a new tab',
    );
  });
});

describe('a pill on an issue row (glyph mode)', () => {
  test('linkedPillName builds the name from an explicit lead word', () => {
    const one = pr({ number: 9 });
    for (const [relation, lead] of [
      ['closes', 'Fixed by'],
      ['refs', 'Refs'],
      ['mentions', 'Mentions'],
    ] as const) {
      const name = linkedPillName(one, one.repo, null, relation, lead);
      expect(name.startsWith(`${lead} #9`)).toBe(true);
      expect(name).not.toContain(`${relation} #9`);
    }
  });

  const on = (
    p: LinkedPullRequest,
    relation: 'closes' | 'refs' | 'mentions' = 'closes',
    renderCi: PillCiRenderer = noCi,
  ) => linkedRow('k', 'alrayyes/app', [p], renderCi, relation, true);

  test('the row says the relation once and the pill carries the number alone', () => {
    const row = on(pr());
    const pill = row.pill(pr());
    expect(row.lead).toBe('Fixed by');
    expect(pill.word).toBeUndefined();
    expect(pill.text).toBe('#12');
  });

  test('a refs row leads with Refs', () => {
    expect(on(pr(), 'refs').lead).toBe('Refs');
  });

  test('the pipeline is a glyph, not a pill, and the name keeps the relation', () => {
    const pill = on(pr(), 'closes', ci).pill(pr());
    expect(pill.glyph).toBe(badge);
    expect(pill.badge).toBeUndefined();
    expect(pill.name).toBe(
      'Fixed by #12 Running. 3 of 5 checks done, pull request, closes this issue',
    );
  });

  test('the plain mode keeps the full pill and no lead', () => {
    const row = linkedRow('k', 'alrayyes/app', [pr()], ci);
    expect(row.lead).toBeUndefined();
    expect(row.pill(pr()).badge).toBe(badge);
    expect(row.pill(pr()).glyph).toBeUndefined();
  });
});
