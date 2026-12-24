/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import {
  HELP_GROUPS,
  helpSlugs,
  indexGroups,
  indexLegacy,
  LEGACY_DOCS,
  OLD_ADDRESSES,
  replacementsFor,
  resolveSlug,
  USER_DOCS,
  type WrittenDoc,
} from './docs-list';

const page = (slug: string, group: WrittenDoc['group']): WrittenDoc => ({
  slug,
  title: slug,
  description: `About ${slug}`,
  group,
});

describe('the index groups', () => {
  test('are the four task groups, in order', () => {
    expect(HELP_GROUPS.map((g) => g.title)).toEqual([
      'Get connected',
      'Merge pull requests',
      'Fix a problem',
      'Understand the board',
    ]);
  });

  test('show a group only when it has a written page', () => {
    const docs = [page('b', 'merge'), page('c', 'merge'), page('d', 'fix')];
    expect(
      indexGroups(docs).map((g) => [g.title, g.docs.map((d) => d.slug)]),
    ).toEqual([
      ['Merge pull requests', ['b', 'c']],
      ['Fix a problem', ['d']],
    ]);
  });

  test('show nothing when no page is written', () => {
    expect(indexGroups([])).toEqual([]);
  });

  test('hold every written page in a known group', () => {
    const ids = HELP_GROUPS.map((g) => g.id);
    for (const d of USER_DOCS) expect(ids).toContain(d.group);
  });
});

describe('an old address', () => {
  const old = { gone: { title: 'Gone', replacedBy: ['a', 'missing', 'b'] } };

  test('lists only the replacements that are written', () => {
    const written = [page('a', 'merge'), page('b', 'fix')];
    expect(replacementsFor('gone', written, old).map((d) => d.slug)).toEqual([
      'a',
      'b',
    ]);
  });

  test('has no replacement page while none is written', () => {
    expect(replacementsFor('gone', [], old)).toEqual([]);
    expect(replacementsFor('other', [page('a', 'merge')], old)).toEqual([]);
  });

  test('is never a page of the new layout or in the index', () => {
    for (const slug of Object.keys(OLD_ADDRESSES)) {
      expect(USER_DOCS.map((d) => d.slug)).not.toContain(slug);
    }
  });

  test('names the pull request actions replacements', () => {
    expect(OLD_ADDRESSES['pull-request-actions'].replacedBy).toContain(
      'why-cant-i-merge-this',
    );
  });
});

describe('the old How Merge is held back address', () => {
  test('moves to the pages that explain a held-back Merge', () => {
    expect(
      replacementsFor('how-merge-is-held-back').map((d) => d.slug),
    ).toEqual([
      'why-cant-i-merge-this',
      'what-a-row-offers',
      'merge-when-checks-pass',
      'when-an-action-is-refused',
    ]);
  });

  test('opens the list of its replacements, not a page', () => {
    expect(resolveSlug('how-merge-is-held-back')?.kind).toBe('moved');
  });
});

describe('the old forge differences address', () => {
  test('moves to the conflict page and the differences page', () => {
    expect(replacementsFor('forge-differences').map((d) => d.slug)).toEqual([
      'when-a-forgejo-conflict-isnt-confirmed',
      'what-works-differently-on-each-forge',
    ]);
  });

  test('opens the list of its replacements, not a page', () => {
    expect(resolveSlug('forge-differences')?.kind).toBe('moved');
  });
});

describe('the old issues address', () => {
  test('moves to the seven Issues pages', () => {
    expect(replacementsFor('issues')).toHaveLength(7);
  });

  test('opens the list of its replacements, not a page', () => {
    expect(resolveSlug('issues')?.kind).toBe('moved');
  });
});

describe('the old live updates address', () => {
  test('moves to the eleven live update pages', () => {
    expect(replacementsFor('live-updates')).toHaveLength(11);
  });

  test('opens the list of its replacements, not a page', () => {
    expect(resolveSlug('live-updates')?.kind).toBe('moved');
  });
});

describe('the old pull request pages address', () => {
  test('moves to the fourteen pull request pages', () => {
    expect(replacementsFor('pull-request-pages')).toHaveLength(14);
  });

  test('opens the list of its replacements, not a page', () => {
    expect(resolveSlug('pull-request-pages')?.kind).toBe('moved');
  });
});

describe('the old main branches address', () => {
  test('moves to the seven Branches pages', () => {
    expect(replacementsFor('main-branches')).toHaveLength(7);
  });

  test('opens the list of its replacements, not a page', () => {
    expect(resolveSlug('main-branches')?.kind).toBe('moved');
  });
});

describe('the old webhooks address', () => {
  test('moves to the six webhook pages', () => {
    expect(replacementsFor('webhooks')).toHaveLength(6);
  });

  test('opens the list of its replacements, not a page', () => {
    expect(resolveSlug('webhooks')?.kind).toBe('moved');
  });
});

describe('the page for the removed server variables', () => {
  test('moves to saving an app in the board', () => {
    expect(
      replacementsFor('give-the-server-your-github-app').map((d) => d.slug),
    ).toEqual(['use-a-github-app-you-already-have']);
  });
});

describe('the old GitHub App address', () => {
  test('moves to the nine GitHub App pages', () => {
    expect(replacementsFor('github-app').map((d) => d.slug)).toHaveLength(9);
  });

  test('opens the list of its replacements, not a page', () => {
    expect(resolveSlug('github-app')?.kind).toBe('moved');
  });
});

describe('the old accounts address', () => {
  test('moves to the ten sign-in and connection pages', () => {
    expect(replacementsFor('accounts').map((d) => d.slug)).toHaveLength(10);
  });

  test('opens the list of its replacements, not a page', () => {
    expect(resolveSlug('accounts')?.kind).toBe('moved');
  });
});

describe('the old rate limits address', () => {
  test('moves to the four rate limit pages', () => {
    expect(replacementsFor('rate-limits').map((d) => d.slug)).toEqual([
      'why-the-forge-limits-your-requests',
      'read-the-rate-limit-gauges',
      'when-the-rate-limit-is-reached',
      'the-reserve-for-your-own-actions',
    ]);
  });

  test('opens the list of its replacements, not a page', () => {
    expect(resolveSlug('rate-limits')?.kind).toBe('moved');
  });
});

describe('the legacy pages', () => {
  test('are not also pages of the new layout', () => {
    const written = new Set(USER_DOCS.map((d) => d.slug));
    for (const d of LEGACY_DOCS) expect(written.has(d.slug)).toBe(false);
  });
});

describe('the legacy list in the index', () => {
  const legacy = [
    { slug: 'old', title: 'Old', description: 'x' },
    { slug: 'kept', title: 'Kept', description: 'y' },
  ];
  const old = { old: { title: 'Old', replacedBy: ['a'] } };

  test('leaves out a page once a replacement is written', () => {
    expect(
      indexLegacy(legacy, [page('a', 'merge')], old).map((d) => d.slug),
    ).toEqual(['kept']);
  });

  test('keeps a page listed until every replacement is written', () => {
    const partial = { old: { title: 'Old', replacedBy: ['a', 'b'] } };
    expect(
      indexLegacy(legacy, [page('a', 'merge')], partial).map((d) => d.slug),
    ).toEqual(['old', 'kept']);
  });

  test('keeps an old address listed while no replacement is written', () => {
    expect(indexLegacy(legacy, [], old).map((d) => d.slug)).toEqual([
      'old',
      'kept',
    ]);
  });
});

describe('resolving an address', () => {
  const written = [page('a', 'merge'), page('b', 'fix')];
  const legacy = [
    { slug: 'old', title: 'Old', description: 'x' },
    { slug: 'long', title: 'Long', description: 'y' },
  ];
  const oldAddresses = { old: { title: 'Old', replacedBy: ['a', 'b'] } };
  const resolve = (slug: string) =>
    resolveSlug(slug, { written, legacy, old: oldAddresses });

  test('opens a written page with its neighbours in its own list', () => {
    expect(resolve('b')).toEqual({
      kind: 'doc',
      doc: written[1],
      previous: written[0],
      next: undefined,
    });
  });

  test('opens a legacy page that has no replacement written', () => {
    expect(resolveSlug('long', { written, legacy, old: oldAddresses })).toEqual(
      {
        kind: 'doc',
        doc: legacy[1],
        previous: legacy[0],
        next: undefined,
      },
    );
  });

  test('opens the list of replacements for an old address', () => {
    expect(resolve('old')).toEqual({
      kind: 'moved',
      title: 'Old',
      replacements: [written[0], written[1]],
    });
  });

  test('keeps opening the legacy page until every replacement is written', () => {
    const partial = {
      old: { title: 'Old', replacedBy: ['a', 'zzz', 'b'] },
    };
    const r = resolveSlug('old', { written, legacy, old: partial });
    expect(r).toMatchObject({ kind: 'doc', doc: legacy[0] });
  });

  test('falls back to the legacy page while no replacement is written', () => {
    const r = resolveSlug('old', { written: [], legacy, old: oldAddresses });
    expect(r).toMatchObject({ kind: 'doc', doc: legacy[0] });
  });

  test('is nothing for an unknown slug, or an old address with no page', () => {
    expect(resolve('nope')).toBeNull();
    expect(
      resolveSlug('gone', {
        written: [],
        legacy: [],
        old: { gone: { title: 'Gone', replacedBy: ['a'] } },
      }),
    ).toBeNull();
  });

  test('lists every address that opens something', () => {
    expect(helpSlugs({ written, legacy, old: oldAddresses })).toEqual([
      'a',
      'b',
      'old',
      'long',
    ]);
  });
});
