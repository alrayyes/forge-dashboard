/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { markSegments } from '../ui/search-marks';
import { docsIndex } from './docs';
import { USER_DOCS } from './docs-list';
import { createSearch, highlight, type Marks, searchRecords } from './search';

const docs = [
  {
    slug: 'bring-a-branch-up-to-date',
    title: 'Bring a branch up to date',
    description: 'Update a branch that is behind.',
    headings: [],
    text: '',
    sections: [
      { id: null, heading: null, text: 'A behind branch can be updated.' },
      {
        id: 'ask-a-bot',
        heading: 'Ask a bot',
        text: 'Dependabot and Renovate pull requests have a rebase button of their own.',
      },
    ],
  },
  {
    slug: 'connect-github',
    title: 'Connect GitHub',
    description: 'Link an account or an App installation.',
    headings: [],
    text: '',
    sections: [
      {
        id: 'tokens',
        heading: 'Tokens',
        text: 'Paste a token with repo scope.',
      },
    ],
  },
];

const search = createSearch(searchRecords(docs));
const words = (s: Marks) =>
  markSegments(s.text, s.ranges)
    .filter((x) => x.marked)
    .map((x) => x.text);

describe('searchRecords', () => {
  test('makes a record per section, the lead carrying the title', () => {
    const records = searchRecords(docs);
    expect(records.map((r) => [r.slug, r.anchor])).toEqual([
      ['bring-a-branch-up-to-date', null],
      ['bring-a-branch-up-to-date', 'ask-a-bot'],
      ['connect-github', null],
      ['connect-github', 'tokens'],
    ]);
    expect(records[0].title).toBe('Bring a branch up to date');
    expect(records[1].title).toBe('');
  });

  test('gives a doc with no lead one from its description', () => {
    expect(searchRecords(docs)[2]).toMatchObject({
      anchor: null,
      text: 'Link an account or an App installation.',
    });
  });
});

describe('a search', () => {
  test('lists the doc with the matching section and the word marked', () => {
    const [hit] = search('rebase');
    expect(hit.slug).toBe('bring-a-branch-up-to-date');
    expect(hit.sections).toHaveLength(1);
    expect(hit.sections[0].anchor).toBe('ask-a-bot');
    expect(hit.sections[0].heading).toBe('Ask a bot');
    expect(words(hit.sections[0].snippet)).toEqual(['rebase']);
  });

  test('matches the start of a word, in any case', () => {
    const [hit] = search('DEPEND');
    expect(words(hit.sections[0].snippet)).toEqual(['Dependabot']);
  });

  test('matches a doc by its title, opening the top of the page', () => {
    const [hit] = search('github');
    expect(hit.slug).toBe('connect-github');
    expect(words(hit.title)).toEqual(['GitHub']);
    expect(hit.sections[0].anchor).toBeNull();
  });

  test('needs every word of the query', () => {
    expect(search('rebase token')).toEqual([]);
    expect(search('rebase button')).toHaveLength(1);
  });

  test('finds nothing for a blank query or a stranger', () => {
    expect(search('')).toEqual([]);
    expect(search('   ')).toEqual([]);
    expect(search('zebra')).toEqual([]);
  });

  test('cuts a long section to a snippet around the match', () => {
    const long = Array.from({ length: 80 }, (_, i) => `word${i}`).join(' ');
    const s = createSearch(
      searchRecords([
        {
          ...docs[1],
          sections: [{ id: 'x', heading: 'X', text: `${long} needle ${long}` }],
        },
      ]),
    );
    const snippet = s('needle')[0].sections[0].snippet;
    const flat = snippet.text;
    expect(flat.length).toBeLessThan(200);
    expect(flat.startsWith('…')).toBe(true);
    expect(flat.endsWith('…')).toBe(true);
    expect(words(snippet)).toEqual(['needle']);
  });
});

describe('a snippet', () => {
  const filler = Array.from({ length: 80 }, (_, i) => `word${i}`).join(' ');
  const s = createSearch(
    searchRecords([
      {
        ...docs[1],
        sections: [
          {
            id: 'x',
            heading: 'X',
            text: `${filler} needle ${filler} haystack ${filler} needle`,
          },
        ],
      },
    ]),
  );
  const snippet = (query: string) => s(query)[0].sections[0].snippet;

  test('shows every search word the section holds, however far apart', () => {
    expect(words(snippet('haystack needle'))).toEqual(['needle', 'haystack']);
    expect(snippet('haystack needle').text.length).toBeLessThan(300);
  });

  test('shows a mistyped second word too', () => {
    expect(words(snippet('needle haystak'))).toEqual(['needle', 'haystack']);
  });
});

describe('highlight', () => {
  test('marks whole words that start with a term', () => {
    expect(highlight('A Rebases rebase.', ['rebase'])).toEqual({
      text: 'A Rebases rebase.',
      ranges: [
        [2, 9],
        [10, 16],
      ],
    });
  });

  test('splits words where the matcher does, at an underscore', () => {
    expect(words(highlight('set FD_TOKEN_FILE', ['token']))).toEqual(['TOKEN']);
  });

  test('marks nothing without terms', () => {
    expect(highlight('plain', [])).toEqual({ text: 'plain', ranges: [] });
  });
});

// A doc added to the list is searchable with nothing else changed.
describe('the shipped docs', () => {
  test('every doc is findable by its own title', async () => {
    const sources = Object.fromEntries(
      USER_DOCS.map((d) => [
        d.slug,
        readFileSync(
          join(import.meta.dir, '..', '..', '..', '..', 'docs', `${d.slug}.md`),
          'utf8',
        ),
      ]),
    );
    const s = createSearch(searchRecords(await docsIndex(sources)));
    for (const d of USER_DOCS) {
      expect(s(d.title).map((h) => h.slug)).toContain(d.slug);
    }
  });
});
