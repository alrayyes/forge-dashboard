// Search over Help's docs (#6855). The records come from the docs list, one
// per section, so a doc added to the list is searchable with nothing else
// changed. MiniSearch ranks them in the browser, so a search asks no server.
import MiniSearch from 'minisearch';
import type { Range } from '../ui/search-marks.ts';
import type { HelpDoc } from './docs.ts';

export interface SearchRecord {
  id: string;
  slug: string;
  /** The doc's title on its lead record, empty on the rest. */
  title: string;
  heading: string | null;
  /** The heading's anchor, or null for the top of the page. */
  anchor: string | null;
  text: string;
}

/** A text and where the matcher matched in it, as Marked draws it. */
export interface Marks {
  text: string;
  ranges: Range[];
}

export interface SectionHit {
  anchor: string | null;
  heading: string | null;
  headingMarked: Marks;
  snippet: Marks;
}

export interface DocHit {
  slug: string;
  title: Marks;
  sections: SectionHit[];
}

type Searchable = Pick<HelpDoc, 'slug' | 'title' | 'description' | 'sections'>;

export function searchRecords(docs: readonly Searchable[]): SearchRecord[] {
  return docs.flatMap((doc) => {
    const lead = doc.sections.find((s) => s.id === null);
    const records: SearchRecord[] = [
      {
        id: `${doc.slug}#`,
        slug: doc.slug,
        title: doc.title,
        heading: null,
        anchor: null,
        text: lead?.text || doc.description,
      },
    ];
    for (const s of doc.sections) {
      if (s.id === null) continue;
      records.push({
        id: `${doc.slug}#${s.id}`,
        slug: doc.slug,
        title: '',
        heading: s.heading,
        anchor: s.id,
        text: s.text,
      });
    }
    return records;
  });
}

// Words as the matcher cuts them: MiniSearch splits at spaces and punctuation,
// an underscore among it.
const WORDS = /[^\n\r\p{Z}\p{P}]+/gu;

// A whole word is marked when it starts with a matched term.
export function highlight(text: string, terms: readonly string[]): Marks {
  const lower = terms.map((t) => t.toLowerCase()).filter(Boolean);
  const ranges: Range[] = [];
  for (const { 0: word, index } of text.matchAll(WORDS))
    if (lower.some((t) => word.toLowerCase().startsWith(t)))
      ranges.push([index, index + word.length]);
  return { text, ranges };
}

type Stretch = [start: number, end: number];

// A stretch of text around a position, cut at spaces.
function around(
  text: string,
  at: number,
  reach: number,
  length: number,
): Stretch {
  let start = Math.max(0, at - reach);
  if (start > 0) {
    const space = text.indexOf(' ', start);
    start = space === -1 || space > at ? at : space + 1;
  }
  let end = Math.min(text.length, start + length);
  if (end < text.length) {
    const space = text.lastIndexOf(' ', end);
    if (space > at) end = space;
  }
  return [start, end];
}

function joined(stretches: Stretch[]): Stretch[] {
  const out: Stretch[] = [];
  for (const [start, end] of stretches.sort((a, b) => a[0] - b[0])) {
    const last = out[out.length - 1];
    if (last && start <= last[1] + 1) last[1] = Math.max(last[1], end);
    else out.push([start, end]);
  }
  return out;
}

// The text around the first matched word, then around every search word that
// stretch leaves out. `words` holds the terms each search word matched.
function snippetOf(
  text: string,
  terms: readonly string[],
  words: readonly (readonly string[])[],
): Marks {
  const first = around(
    text,
    highlight(text, terms).ranges[0]?.[0] ?? 0,
    40,
    150,
  );
  const stretches = [first];
  for (const word of words) {
    const found = highlight(text, word).ranges;
    const shown = found.some(([from, to]) =>
      stretches.some(([start, end]) => from >= start && to <= end),
    );
    if (found.length > 0 && !shown)
      stretches.push(around(text, found[0][0], 30, 80));
  }
  const cuts = joined(stretches);
  let cut = cuts.map(([start, end]) => text.slice(start, end)).join(' … ');
  if (cuts[0][0] > 0) cut = `…${cut}`;
  if (cuts[cuts.length - 1][1] < text.length) cut = `${cut}…`;
  return highlight(cut, terms);
}

export function createSearch(
  records: readonly SearchRecord[],
): (query: string) => DocHit[] {
  const index = new MiniSearch<SearchRecord>({
    fields: ['title', 'heading', 'text'],
    storeFields: ['slug', 'anchor', 'heading', 'text'],
    searchOptions: {
      prefix: true,
      fuzzy: 0.2,
      combineWith: 'AND',
      boost: { title: 3, heading: 2 },
    },
  });
  index.addAll(records as SearchRecord[]);
  const titles = new Map(
    records.filter((r) => r.title).map((r) => [r.slug, r.title]),
  );

  // What each word of the query matched, record by record.
  const termsByWord = (query: string) =>
    (query.match(WORDS) ?? []).map(
      (word) =>
        new Map(index.search(word).map((hit) => [hit.id as string, hit.terms])),
    );

  return (query) => {
    if (!query.trim()) return [];
    const words = termsByWord(query);
    const groups = new Map<
      string,
      { terms: Set<string>; sections: SectionHit[] }
    >();
    for (const hit of index.search(query)) {
      const slug = hit.slug as string;
      const group = groups.get(slug) ?? { terms: new Set(), sections: [] };
      groups.set(slug, group);
      const terms = hit.terms as string[];
      for (const t of terms) group.terms.add(t);
      const heading = hit.heading as string | null;
      group.sections.push({
        anchor: hit.anchor as string | null,
        heading,
        headingMarked: highlight(heading ?? '', terms),
        snippet: snippetOf(
          hit.text as string,
          terms,
          words.map((byId) => byId.get(hit.id as string) ?? []),
        ),
      });
    }
    return [...groups].map(([slug, g]) => ({
      slug,
      title: highlight(titles.get(slug) ?? slug, [...g.terms]),
      sections: g.sections,
    }));
  };
}
