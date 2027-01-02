// Outside connection settings and setup, the web app decides nothing from a
// forge's name: the API sends the fact (the forge-agnostic part of the
// split-frontend-by-feature change). This fails on any forge name in the web
// app's code, strings, markup and CSS. Comments aren't read. What may stay is
// listed in EXCEPTIONS, each with its reason.
// Run by `bun run lint:forges` (lefthook, ci.yml).
import { readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

// Svelte is the web workspace's dependency, so it's asked for from there.
const { parse } = createRequire(
  new URL('../web/package.json', import.meta.url),
)('svelte/compiler') as {
  parse: (source: string, options: { modern: true }) => unknown;
};

// Identifiers and product names, in any case: github, forgejo, gitea, and the
// short forms GH and FJ as whole words, which covers `--gh` and `.fj` too.
const NAME = /github|forgejo|gitea|\b(?:GH|FJ)\b/i;

const SOURCE = /\.([cm]?[jt]s|[jt]sx|json|svelte|css|html)$/;

// `file` alone exempts the file. `allow` removes its matches from each line
// before the line is read, in `file` when one is given.
export const EXCEPTIONS: { file?: RegExp; allow?: RegExp; why: string }[] = [
  {
    file: /^web\/src\/lib\/features\/connections\//,
    why: 'connection settings',
  },
  {
    file: /^web\/src\/lib\/(LinkedAccounts|SignedInCard)\.svelte$/,
    why: "connection settings on the Account page, kept out of the feature's index so the login page doesn't load their styles",
  },
  {
    file: /^web\/src\/lib\/(data\/unaccepted-permissions\.ts|ui\/NoForgeConnected\.svelte)$/,
    why: 'connection settings, which Settings and Main branches share',
  },
  { file: /^web\/src\/routes\/setup\//, why: 'setup' },
  { file: /^web\/src\/lib\/setup-gate\.ts$/, why: 'setup' },
  {
    file: /^web\/src\/lib\/data\/settings-groups\.ts$/,
    allow: /'(github|forgejo)-(token|url)'/g,
    why: 'ids of the connection fields in Settings',
  },
  {
    file: /^web\/src\/lib\/data\/forge-notifications\.ts$/,
    allow: /\bforgejo\b(?= === 'on'|, notifications \})/g,
    why: "the API's field for whether the notifications can be read",
  },
  {
    file: /^web\/src\/lib\/action-error\.ts$/,
    allow: /\(forgejo\|github\): /g,
    why: 'hides a raw server prefix, and decides no behaviour',
  },
  {
    file: /^web\/src\/routes\/\(app\)\/(privacy|disclaimer)\//,
    why: 'prose about the products',
  },
  {
    file: /^web\/src\/lib\/help\/docs-list\.ts$/,
    why: "Help's titles and descriptions, prose about the products",
  },
  {
    file: /^web\/src\/lib\/shell\/Footer\.svelte$/,
    allow: /\bgithub-link\b|<\/svg>GitHub\b/g,
    why: "the footer's link to this project",
  },
  {
    file: /^web\/src\/lib\/features\/insights\/(actions-allowance\.ts|ActionsAllowanceCard\.svelte)$/,
    allow: /\bGitHub\b/g,
    why: "the words of the card about GitHub's Actions allowance, which the API reports for that forge alone; nothing is decided from a name",
  },
  {
    file: /^web\/src\/lib\/ForgeMark\.svelte$/,
    why: "drawings keyed by the brandMark slug the API sends, never by a forge's id or name (#5698)",
  },
  {
    allow: /'\/help\/check-advisories-on-forgejo'/g,
    why: 'the slug of a Help page, which names the page and decides nothing',
  },
  {
    allow: /https:\/\/github\.com\/alrayyes\/forge-dashboard\b/g,
    why: "this project's own docs, licence and releases, not a tracked forge",
  },
  {
    file: /^web\/src\/lib\/features\/changelog\/changelog-references\.ts$/,
    why: "reads this project's own release links, on a public page with no API to ask",
  },
  { file: /\.(test|spec)\.[cm]?[jt]s$/, why: 'tests use the ids as data' },
  { file: /\.component\.ts$/, why: 'component tests use the ids as data' },
  { file: /\.stories\.(svelte|[jt]s)$/, why: 'stories use the ids as data' },
  { file: /\.d\.ts$/, why: 'types only, nothing runs' },
  { file: /^web\/src\/lib\/testdata\//, why: 'recorded API answers for tests' },
  { file: /\.fixture\.json$/, why: 'test data' },
  {
    // Named one by one, so a shipped file can't slip through.
    file: /^web\/src\/lib\/(data\/(forge-labels|milestones-page|sign-in|pull-dashboard|releases)|features\/rows\/pull-row)-fixture\.ts$/,
    why: 'test data',
  },
];

const blank = (text: string) => text.replace(/[^\n]/g, ' ');

// The parser, not a pattern, says where comments are: `//` in a string or a
// regular expression is not one.
function withoutScriptComments(code: string): string {
  const source = ts.createSourceFile(
    'x.ts',
    code,
    ts.ScriptTarget.Latest,
    true,
  );
  const ranges: ts.CommentRange[] = [];
  const visit = (node: ts.Node) => {
    if (node.kind >= ts.SyntaxKind.FirstJSDocNode) {
      if (node.kind <= ts.SyntaxKind.LastJSDocNode) return;
    }
    ranges.push(
      ...(ts.getLeadingCommentRanges(code, node.pos) ?? []),
      ...(ts.getTrailingCommentRanges(code, node.end) ?? []),
    );
    for (const child of node.getChildren(source)) visit(child);
  };
  visit(source);
  let out = code;
  for (const { pos, end } of ranges) {
    out = out.slice(0, pos) + blank(out.slice(pos, end)) + out.slice(end);
  }
  return out;
}

// Strings and unquoted url()s are matched too, and kept: `/*` in one opens
// nothing.
const CSS_PARTS =
  /("(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|url\(\s*[^"'\s)][^)]*\))|\/\*[\s\S]*?\*\//g;

const withoutCssComments = (css: string) =>
  css.replace(CSS_PARTS, (all, kept) => (kept ? all : blank(all)));

type Node = {
  type: string;
  name?: string;
  start: number;
  end: number;
  fragment?: { nodes: Node[] };
  [key: string]: unknown;
};

function walk(value: unknown, visit: (node: Node) => void): void {
  if (!value || typeof value !== 'object') return;
  if (typeof (value as Node).type === 'string') visit(value as Node);
  for (const [key, child] of Object.entries(value)) {
    if (key !== 'metadata') walk(child, visit);
  }
}

// Svelte's parser says where the comments in scripts and markup are. CSS, and
// a `<script>` or `<style>` nested in markup (app.html), it reads as text.
function withoutSvelteComments(text: string): string {
  const root = parse(text, { modern: true }) as unknown as {
    comments?: Node[];
    css?: { content: { start: number; end: number } };
    fragment: unknown;
  };
  let out = text;
  const strip = (
    { start, end }: { start: number; end: number },
    how: (part: string) => string,
  ) => {
    out = out.slice(0, start) + how(out.slice(start, end)) + out.slice(end);
  };
  for (const comment of root.comments ?? []) strip(comment, blank);
  if (root.css) strip(root.css.content, withoutCssComments);
  walk(root.fragment, (node) => {
    if (node.type === 'Comment') strip(node, blank);
    if (node.type !== 'RegularElement') return;
    const how =
      node.name === 'script'
        ? withoutScriptComments
        : node.name === 'style'
          ? withoutCssComments
          : null;
    if (how) for (const child of node.fragment?.nodes ?? []) strip(child, how);
  });
  return out;
}

function withoutComments(file: string, text: string): string {
  if (/\.(svelte|html)$/.test(file)) return withoutSvelteComments(text);
  if (file.endsWith('.css')) return withoutCssComments(text);
  if (file.endsWith('.json')) return text;
  return withoutScriptComments(text);
}

export function findForgeNames(
  file: string,
  text: string,
): { line: number; text: string }[] {
  const applying = EXCEPTIONS.filter((e) => !e.file || e.file.test(file));
  if (applying.some((e) => !e.allow)) return [];
  const original = text.split('\n');
  return withoutComments(file, text)
    .split('\n')
    .flatMap((line, i) => {
      let rest = line;
      for (const e of applying) rest = rest.replace(e.allow as RegExp, '');
      return NAME.test(rest)
        ? [{ line: i + 1, text: (original[i] as string).trim() }]
        : [];
    });
}

export function scanFiles(root: string): string[] {
  const out: string[] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(path.join(root, dir), {
      withFileTypes: true,
    })) {
      const rel = `${dir}/${entry.name}`;
      if (entry.isDirectory()) walk(rel);
      else if (SOURCE.test(entry.name)) {
        const text = readFileSync(path.join(root, rel), 'utf8');
        for (const hit of findForgeNames(rel, text)) {
          out.push(`${rel}:${hit.line}: ${hit.text}`);
        }
      }
    }
  };
  walk('web/src');
  return out.sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
  const failures = scanFiles(root);
  for (const failure of failures) console.error(failure);
  if (failures.length) {
    console.error(
      '\nOutside connection settings and setup, nothing decides from a ' +
        "forge's name: have the API send the fact. An exception goes in " +
        'scripts/check-forge-names.ts, with its reason.',
    );
    process.exit(1);
  }
}
