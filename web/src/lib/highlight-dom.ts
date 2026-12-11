// Colours the fenced blocks inside rendered Markdown, in place (#6841).
// renderMarkdown() stays synchronous: it draws every fence as a plain
// `<pre><code class="language-go">`, and this action upgrades the block once
// the grammar has loaded. Only the code element's children change, so the
// font, the line breaks and the box are the same before and after, and the
// page doesn't move.
//
// The spans are built with createElement and textContent, so the author's text
// can only ever be text. A block whose text would differ afterwards is left as
// it was.
import { highlight } from './highlight';

// Markdown-it writes `language-` and the first word of the info string.
const LANGUAGE = /^language-([A-Za-z0-9_+#.-]{1,40})$/;

function languageOf(code: Element): string | null {
  for (const name of code.classList) {
    const match = LANGUAGE.exec(name);
    if (match) return match[1];
  }
  return null;
}

async function colour(code: HTMLElement, language: string): Promise<boolean> {
  const source = code.textContent ?? '';
  const lines = await highlight(source, language);
  // The block was replaced or edited while the grammar loaded.
  if (!lines || !code.isConnected || code.textContent !== source) return false;
  const fragment = document.createDocumentFragment();
  lines.forEach((line, index) => {
    if (index > 0) fragment.append('\n');
    for (const span of line) {
      if (span.cls === null) {
        fragment.append(span.text);
        continue;
      }
      const el = document.createElement('span');
      el.className = span.cls;
      el.textContent = span.text;
      fragment.append(el);
    }
  });
  if (fragment.textContent !== source) return false;
  code.replaceChildren(fragment);
  code.dataset.highlighted = '';
  return true;
}

// A Svelte action. It reads the blocks under `node` now and again whenever its
// children change, so it works for `{@html}` and for patchHtml alike.
export function highlightCode(node: HTMLElement) {
  // A block is tried once: an unknown language is not asked again each time
  // something else in the container changes.
  const seen = new WeakSet<Element>();
  const scan = () => {
    for (const code of node.querySelectorAll<HTMLElement>('pre > code')) {
      if (seen.has(code)) continue;
      seen.add(code);
      const language = languageOf(code);
      if (!language) continue;
      colour(code, language).catch(() => {
        // The library or the grammar could not be fetched (offline): plain,
        // and tried again the next time the container changes.
        seen.delete(code);
      });
    }
  };
  const observer = new MutationObserver(scan);
  observer.observe(node, { childList: true, subtree: true });
  scan();
  return { destroy: () => observer.disconnect() };
}
