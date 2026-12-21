// Search over Help's docs (#6855). The records come from the docs list, one
// per section, so a doc added to the list is searchable with nothing else
// changed. MiniSearch ranks them in the browser, so a search asks no server.
import MiniSearch from 'minisearch';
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

export interface Segment {
  text: string;
  match: boolean;
}

export interface SectionHit {
  anchor: string | null;
  heading: string | null;
  headingMarked: Segment[];
  snippet: Segment[];
}

export interface DocHit {
  slug: string;
  title: Segment[];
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

const PIECES = /[\p{L}\p{N}_]+|[^\p{L}\p{N}_]+/gu;
const WORD = /^[\p{L}\p{N}_]/u;

// The text in pieces, a whole word marked when it starts with a matched term.
export function highlight(text: string, terms: readonly string[]): Segment[] {
  const lower = terms.map((t) => t.toLowerCase()).filter(Boolean);
  const out: Segment[] = [];
  for (const piece of text.match(PIECES) ?? []) {
    const match =
      WORD.test(piece) && lower.some((t) => piece.toLowerCase().startsWith(t));
    const last = out[out.length - 1];
    if (last && last.match === match) last.text += piece;
    else out.push({ text: piece, match });
  }
  return out;
}

const REACH = 40;
const LENGTH = 150;

// A stretch of text around the first matched word, cut at spaces.
function snippetOf(text: string, terms: readonly string[]): Segment[] {
  const first = highlight(text, terms);
  let at = 0;
  for (const s of first) {
    if (s.match) break;
    at += s.text.length;
  }
  if (at >= text.length) at = 0;
  let start = Math.max(0, at - REACH);
  if (start > 0) {
    const space = text.indexOf(' ', start);
    start = space === -1 || space > at ? at : space + 1;
  }
  let end = Math.min(text.length, start + LENGTH);
  if (end < text.length) {
    const space = text.lastIndexOf(' ', end);
    if (space > at) end = space;
  }
  const cut = highlight(text.slice(start, end), terms);
  if (start > 0) cut.unshift({ text: '…', match: false });
  if (end < text.length) cut.push({ text: '…', match: false });
  return cut;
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

  return (query) => {
    if (!query.trim()) return [];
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
        headingMarked: heading ? highlight(heading, terms) : [],
        snippet: snippetOf(hit.text as string, terms),
      });
    }
    return [...groups].map(([slug, g]) => ({
      slug,
      title: highlight(titles.get(slug) ?? slug, [...g.terms]),
      sections: g.sections,
    }));
  };
}
