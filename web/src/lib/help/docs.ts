// Help's docs: each listed Markdown file as a page, and as the record search
// (#6855) indexes. Both come from one parse, so a heading's id is the same in
// the index and on the page.
import { createRenderer, unlink } from '../markdown.ts';
import { anchor } from './anchor.ts';
import { SHIPPED_DOCS } from './docs-list.ts';

export interface DocHeading {
  /** The anchor GitHub gives the heading, so the docs' own links work. */
  id: string;
  level: number;
  text: string;
}

/** One part of a doc: the lead before its first heading, or a heading's text. */
interface DocSection {
  /** The heading's anchor, or null for the lead. */
  id: string | null;
  heading: string | null;
  text: string;
}

export interface HelpDoc {
  slug: string;
  title: string;
  description: string;
  headings: DocHeading[];
  /** The page's words with no markup, for search. */
  text: string;
  sections: DocSection[];
}

export interface RenderedDoc {
  html: string;
  /** The anchor of the file's own `# Title`, which the page's h1 carries. */
  titleId: string | null;
  headings: DocHeading[];
  text: string;
  sections: DocSection[];
}

type Renderer = Awaited<ReturnType<typeof createRenderer>>;
type Token = ReturnType<Renderer['parse']>[number];

const WEB = /^(https?:|mailto:)/i;
const SITE = /^https?:/i;
const DOC_LINK = /^(?:\.\/)?([a-z0-9-]+)\.md(#.*)?$/;

// Where a link written in a doc goes from inside Help, or null when it names
// something Help doesn't ship, which is then shown as plain text.
export function resolveDocLink(href: string): string | null {
  if (WEB.test(href) || href.startsWith('#')) return href;
  const [, slug, anchor = ''] = DOC_LINK.exec(href) ?? [];
  return SHIPPED_DOCS.some((d) => d.slug === slug)
    ? `/help/${slug}${anchor}`
    : null;
}

const plain = (inline: Token): string =>
  (inline.children ?? [])
    .map((t) => (t.type === 'softbreak' ? ' ' : t.content))
    .join('');

const NEW_TAB = '<span class="sr-only"> (opens in a new tab)</span>';
// ExternalLinkIcon.svelte's mark, as markup, since the page sets the doc with
// {@html}. A test keeps the two paths the same.
const ICON =
  '<svg class="external-icon" viewBox="0 0 16 16" width="12" height="12" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M9 2h5v5M14 2 7.5 8.5M12 9.5V13a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1h3.5"/></svg>';

// A picture is a file of docs/pictures/ with a dark twin beside it
// (name-dark.webp), both shipped by the build at /help/pictures/. Anything else
// is left to the shared image rule, which shows its alt text and loads nothing.
const PICTURE = /^pictures\/([a-z0-9]+(?:-[a-z0-9]+)*)\.webp$/;

function helpRenderer(md: Renderer): Renderer {
  const image = md.renderer.rules.image;
  md.renderer.rules.image = (tokens, idx, options, env, self) => {
    const name = PICTURE.exec(String(tokens[idx].attrGet('src') ?? ''))?.[1];
    if (!name || !image) return image?.(tokens, idx, options, env, self) ?? '';
    const alt = md.utils.escapeHtml(
      md.renderer.renderInlineAsText(tokens[idx].children ?? [], options, env),
    );
    // Both themes are in the page and the style sheet shows one, so the
    // system theme and the in-app switch pick the same way the rest does.
    const img = (suffix: string, theme: string) =>
      `<img class="help-pic help-pic-${theme}" src="/help/pictures/${name}${suffix}.webp" alt="${alt}" loading="lazy" decoding="async">`;
    return img('', 'light') + img('-dark', 'dark');
  };
  // A doc's "running.md" is a file name, not a web address in Moldova.
  md.linkify.set({ fuzzyLink: false, fuzzyEmail: false });
  const web = md.renderer.rules.link_open;
  md.renderer.rules.link_open = (tokens, idx, options, env, self) => {
    const href = String(tokens[idx].attrGet('href') ?? '');
    if (web && WEB.test(href)) {
      if (SITE.test(href))
        tokens[idx].meta = { ...tokens[idx].meta, site: true };
      return web(tokens, idx, options, env, self);
    }
    const to = resolveDocLink(href);
    if (to === null) unlink(tokens, idx);
    else tokens[idx].attrSet('href', to);
    return self.renderToken(tokens, idx, options);
  };
  // A link to another site opens in a new tab, so it says so: the mark for
  // the eye and the words for a screen reader (WCAG G201, H83). The joiner
  // keeps the mark on the line of the word before it.
  const close = md.renderer.rules.link_close;
  md.renderer.rules.link_close = (tokens, idx, options, env, self) => {
    let open = idx - 1;
    while (open >= 0 && tokens[open].type !== 'link_open') open--;
    const note = (tokens[open]?.meta as { site?: boolean } | null)?.site
      ? `\u2060<span class="doc-new-tab">${NEW_TAB}${ICON}</span>`
      : '';
    const end = close
      ? close(tokens, idx, options, env, self)
      : self.renderToken(tokens, idx, options);
    return note + end;
  };
  // A wide table scrolls in its own box, which a keyboard must be able to
  // focus.
  let tables = 0;
  md.core.ruler.push('help-tables', () => {
    tables = 0;
  });
  md.renderer.rules.table_open = () =>
    `<div class="doc-scroll" role="region" tabindex="0" aria-label="Table ${++tables}"><table>`;
  md.renderer.rules.table_close = () => '</table></div>';
  md.renderer.rules.blockquote_open = (tokens, idx, options, _env, self) => {
    tokens[idx].attrSet('class', 'callout');
    return self.renderToken(tokens, idx, options);
  };
  return md;
}

// What a token says: an inline run or a code block, and whether it is a heading's.
function wordsAt(
  tokens: Token[],
  i: number,
): { text: string; heading: boolean } | null {
  const token = tokens[i];
  if (token.type === 'inline') {
    return {
      text: plain(token),
      heading: tokens[i - 1]?.type === 'heading_open',
    };
  }
  if (token.type === 'fence' || token.type === 'code_block') {
    return { text: token.content, heading: false };
  }
  return null;
}

let renderer: Promise<Renderer> | null = null;

export async function renderDoc(markdown: string): Promise<RenderedDoc> {
  renderer ??= createRenderer().then(helpRenderer);
  const md = await renderer;
  const env = {};
  const tokens = md.parse(markdown, env);
  const seen = new Map<string, number>();
  const headings: DocHeading[] = [];
  const words: string[] = [];
  const parts: {
    id: string | null;
    heading: string | null;
    words: string[];
  }[] = [{ id: null, heading: null, words: [] }];
  let titleId: string | null = null;
  let body = tokens;
  for (const [i, token] of tokens.entries()) {
    const said = wordsAt(tokens, i);
    if (said !== null) {
      words.push(said.text);
      if (!said.heading) parts[parts.length - 1].words.push(said.text);
    }
    if (token.type !== 'heading_open') continue;
    const text = plain(tokens[i + 1]);
    const base = anchor(text);
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    const id = n === 0 ? base : `${base}-${n}`;
    const level = Number(token.tag.slice(1));
    // The page draws the title itself, from the docs list.
    if (i === 0 && level === 1) {
      titleId = id;
      body = tokens.slice(3);
      continue;
    }
    token.attrSet('id', id);
    headings.push({ id, level, text });
    parts.push({ id, heading: text, words: [] });
  }
  const squash = (w: string[]) => w.join(' ').replace(/\s+/g, ' ').trim();
  const sections = parts
    .map((p) => ({ id: p.id, heading: p.heading, text: squash(p.words) }))
    .filter((s) => s.id !== null || s.text !== '');
  return {
    html: md.renderer.render(body, md.options, env),
    titleId,
    headings,
    text: squash(words),
    sections,
  };
}

// The record per doc, in the list's order, for the docs whose source is given.
export async function docsIndex(
  sources: Record<string, string>,
): Promise<HelpDoc[]> {
  const listed = SHIPPED_DOCS.filter((d) => d.slug in sources);
  return Promise.all(
    listed.map(async (doc) => {
      const { headings, text, sections } = await renderDoc(sources[doc.slug]);
      return { ...doc, headings, text, sections };
    }),
  );
}
