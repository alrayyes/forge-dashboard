// Tokenises a fenced code block for colour (#6841). Shiki (the VS Code
// grammars) through its fine-grained core and the JavaScript regex engine, so
// there is no WASM file. Nothing here is in the dashboard's own chunk: the
// core, the engine and each grammar are imported on first use, one grammar per
// language the fence names.
//
// The result is data, not markup: lines of text, each piece with the name of
// a colour class or null. The caller builds nodes from it, so what reaches the
// page is only text, which cannot be a tag.
import type { HighlighterCore } from 'shiki/core';

type Span = { text: string; cls: string | null };
export type Line = Span[];

// Past this a block stays plain: tokenising is synchronous and a long one
// would hold the page (about a second at 200,000 characters).
const MAX_CHARS = 50_000;
const MAX_LINE_CHARS = 2_000;
// A line that takes longer is left uncoloured from where it stopped, and the
// library says nothing. Its default, 500 ms, is within reach of a slow phone
// or a busy machine on the first line of a language, where the grammar's
// patterns are compiled (#7246). This only guards against a runaway pattern.
const MAX_LINE_MS = 5_000;

const PREFIX = '--tok-';
const THEME = 'css-variables';
// What the theme writes for a token, e.g. `var(--tok-token-keyword)`.
const COLOUR = /^var\(--tok-token-([a-z-]+)\)$/;

type Languages = Record<string, () => Promise<{ default: unknown }>>;
type Engine = { core: HighlighterCore; languages: Languages };

let engine: Promise<Engine> | null = null;
const loading = new Map<string, Promise<boolean>>();

function load(): Promise<Engine> {
  // A failed import is not cached: a later block must be able to try again
  // once the network is back.
  engine ??= Promise.all([
    import('shiki/core'),
    import('shiki/engine/javascript'),
    import('shiki/langs'),
  ])
    .then(async ([core, js, langs]) => ({
      core: await core.createHighlighterCore({
        // Colours come from CSS variables, so light, dark and forced colours
        // are the page's to decide. No font style: bold or italic would
        // change a glyph's width and move the text.
        themes: [
          core.createCssVariablesTheme({
            name: THEME,
            variablePrefix: PREFIX,
            fontStyle: false,
          }),
        ],
        langs: [],
        engine: js.createJavaScriptRegexEngine(),
      }),
      languages: langs.bundledLanguages as unknown as Languages,
    }))
    .catch((err) => {
      engine = null;
      throw err;
    });
  return engine;
}

function loadLanguage(e: Engine, name: string): Promise<boolean> {
  let pending = loading.get(name);
  if (!pending) {
    pending = e.languages[name]()
      .then((mod) => e.core.loadLanguage(mod.default as never))
      .then(() => true)
      .catch((err) => {
        // Not cached, so a later block can fetch the grammar again.
        loading.delete(name);
        throw err;
      });
    loading.set(name, pending);
  }
  return pending;
}

// A fence's info string is the author's text: only a name the library ships
// counts, never one inherited from the object.
function known(e: Engine, name: string): boolean {
  return Object.hasOwn(e.languages, name);
}

function classOf(colour: string | undefined): string | null {
  const match = colour ? COLOUR.exec(colour) : null;
  return match ? `tok-${match[1]}` : null;
}

// The lines of `code` as coloured pieces, or null when the block should stay
// plain: an unknown language, a block too big, or text the grammar can't read.
// It rejects when the library or the grammar can't be fetched.
export async function highlight(
  code: string,
  language: string,
): Promise<Line[] | null> {
  if (code.length > MAX_CHARS) return null;
  const name = language.toLowerCase();
  const e = await load();
  if (!known(e, name)) return null;
  await loadLanguage(e, name);
  try {
    const { tokens } = e.core.codeToTokens(code, {
      lang: name,
      theme: THEME,
      tokenizeMaxLineLength: MAX_LINE_CHARS,
      tokenizeTimeLimit: MAX_LINE_MS,
    });
    return tokens.map((line) => {
      const spans: Span[] = [];
      for (const token of line) {
        const cls = classOf(token.color);
        const last = spans[spans.length - 1];
        if (last && last.cls === cls) last.text += token.content;
        else spans.push({ text: token.content, cls });
      }
      return spans;
    });
  } catch {
    return null;
  }
}
