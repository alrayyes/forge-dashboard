// Release notes in plain words (#6168). release-please writes them for
// developers: a bold scope, a commit hash link after every entry, one line per
// dependency bump. The page turns that into what a user can read. The Markdown
// is tidied before it renders, and the scope becomes a chip after.

const COMMIT_LINK =
  /\s*\(\[[0-9a-f]{7,40}\]\([^)\s]*\/commit\/[0-9a-f]{7,40}\)\)/g;
const DEPS_ENTRY = /^\s*[*+-]\s+\*\*deps(?:-dev)?:\*\*/;
const ENTRY = /^\s*(?:[*+-]|\d+[.)])\s/;
const FENCE = /^ {0,3}(`{3,}|~{3,})/;

const dependencyLine = (count: number) =>
  `* **deps:** ${count} dependency ${count === 1 ? 'update' : 'updates'}`;

// Tracks a code fence line by line, so nothing inside one is rewritten.
function fenceTracker() {
  let open: string | null = null;
  // True for a fence line and for every line inside a fence.
  return (line: string): boolean => {
    const m = FENCE.exec(line);
    if (open) {
      if (m && m[1][0] === open) open = null;
      return true;
    }
    if (!m) return false;
    open = m[1][0];
    return true;
  };
}

const HEADING = /^#{1,6}\s/;
const BREAKING_HEADING = /^#{1,6}\s.*BREAKING/i;
// What a folded entry takes with it: indented lines and a "closes [#N]" tail.
const CONTINUATION = /^(?:\s{2,}\S|closes\s)/i;

// The index of the last line that belongs to the entry starting at `from`.
function lastContinuation(lines: string[], from: number): number {
  let i = from;
  while (i + 1 < lines.length && CONTINUATION.test(lines[i + 1])) i++;
  return i;
}

// A dependency entry that carries a breaking change is read, not counted.
const foldable = (line: string) =>
  DEPS_ENTRY.test(line) && !/BREAKING/.test(line);

// Takes the commit hash links off, and folds each section's dependency
// entries into one "N dependency updates" entry where the first one stood.
// The fold drops those entries' own item links and continuation lines. A
// BREAKING CHANGES section, and any dependency line that says BREAKING, is
// never folded: it holds what a reader has to act on.
export function readableNotes(notes: string): string {
  const out: string[] = [];
  const lines = notes.split('\n');
  const inFence = fenceTracker();
  let breaking = false;
  let depsAt = -1;
  let deps = 0;
  const flush = () => {
    if (depsAt >= 0) out[depsAt] = dependencyLine(deps);
    depsAt = -1;
    deps = 0;
  };
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    if (inFence(raw)) {
      out.push(raw);
      continue;
    }
    if (HEADING.test(raw)) {
      flush();
      breaking = BREAKING_HEADING.test(raw);
    }
    if (breaking || !foldable(raw)) {
      out.push(ENTRY.test(raw) ? raw.replace(COMMIT_LINK, '') : raw);
      continue;
    }
    if (depsAt < 0) {
      depsAt = out.length;
      out.push('');
    }
    deps++;
    i = lastContinuation(lines, i);
  }
  flush();
  return out.join('\n');
}

const LABELS: Record<string, string> = {
  web: 'Web app',
  api: 'API',
  deps: 'Dependencies',
  'deps-dev': 'Dependencies',
  ci: 'Build and CI',
  docs: 'Docs',
  mcp: 'MCP',
  ui: 'Interface',
};

function wordLabel(scope: string): string {
  const known = LABELS[scope];
  if (known) return known;
  const words = scope.replace(/[-_]+/g, ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

// "web/api" is two scopes in one entry, each said in plain words.
function scopeLabel(scope: string): string {
  return scope.split('/').map(wordLabel).join(' / ');
}

const LEADING_SCOPE =
  /(<li>(?:<p>)?)<strong>([a-z][a-z0-9_-]*(?:\/[a-z][a-z0-9_-]*)*):<\/strong>/g;

// A list entry's leading bold scope becomes a chip with the scope in plain
// words. Only a lower-case word is taken, so no markup can reach the chip.
export function scopeChips(html: string): string {
  return html.replace(
    LEADING_SCOPE,
    (_all, open: string, scope: string) =>
      `${open}<span class="scope-chip">${scopeLabel(scope)}</span>`,
  );
}
