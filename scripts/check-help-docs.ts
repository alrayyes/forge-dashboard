// Help ships the end-user docs inside the app (#6852), so every file under
// docs/ needs a decision: USER_DOCS (short pages in the task groups),
// LEGACY_DOCS (long pages not yet rewritten) or NOT_IN_HELP (not shipped), all
// in web/src/lib/help/docs-list.ts. A USER_DOCS page over MAX_WORDS words
// fails and is named; a legacy page is exempt until it is rewritten. Also
// fails on an image in a shipped doc that is not a WebP picture of
// docs/pictures/ with a dark twin and alt text, on a picture over
// MAX_PICTURE_BYTES and on one no doc shows (#7564), a link to a .md file Help doesn't ship (it would
// show as plain text, #7438; reference-style links and raw <a href> are not
// checked), and a shipped doc with a run of more than MAX_RUN lines under no
// heading, since Help's outline lists headings (#7437). Also fails on a real
// name or example address of the owner's accounts and on a forge source link
// pinned to a version, because the repo is public (#7439), and on a path into
// the repository's source (#7456).
// Run by `bun run lint:help`, lefthook and ci.yml;
// its test is check-help-docs.test.ts.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  LEGACY_DOCS,
  MAX_WORDS,
  NOT_IN_HELP,
  USER_DOCS,
} from '../web/src/lib/help/docs-list';

export interface Lists {
  /** Short pages in the new layout: held to the word cap. */
  listed: readonly string[];
  /** Long pages not yet rewritten: shipped, but exempt from the word cap. */
  legacy?: readonly string[];
  excluded: readonly string[];
}

// The most bytes one picture may take. Each stays in git history for good, so
// a picture is cropped to the part it is about, and compressed, to fit.
export const MAX_PICTURE_BYTES = 40_000;

// The longest run of lines a shipped doc may have without a heading.
export const MAX_RUN = 150;

// Names that belong to the owner's own accounts and must not appear in a
// shipped doc. Add one here when a doc leaks another. Examples use
// example-org/example-repo.
export const REAL_NAMES: readonly string[] = [
  'hush-hush',
  'forge-dashboard-e2e-fixture',
];

// An address in the form forge/owner/repo/number, with the owner's account.
const OWN_ADDRESS = /\b(?:github|forgejo|codeberg)\/alrayyes\//;

// A link into a forge's source on a version branch, such as
// codeberg.org/forgejo/forgejo/src/branch/v16.0/..., which drifts and 404s.
// A tag link is fixed, so it is allowed.
const PINNED_SOURCE = /\/src\/branch\/v\d[\w.-]*\//;

// A path into this repository's source. The lookbehind skips a forge URL and a
// relative build path (./cmd/...), which are not pointers to a file a reader
// of Help can open. #7456
const SOURCE_PATH =
  /(?<![\w./-])(?:internal\/|cmd\/|web\/src\/|api\/openapi\.yaml)/;

const LISTS: Lists = {
  listed: USER_DOCS.map((d) => d.slug),
  legacy: LEGACY_DOCS.map((d) => d.slug),
  excluded: NOT_IN_HELP,
};

// The words a reader meets: link addresses and markup marks don't count.
export function countWords(body: string): number {
  return body
    .replace(/\]\(\s*<?[^)\s>]*[^)]*\)/g, ']')
    .split(/\s+/)
    .filter((w) => /[\p{L}\p{N}]/u.test(w)).length;
}

// Links to a .md file, without code fences and inline code, which are text.
function mdLinkTargets(body: string): string[] {
  const text = body
    .replace(/^( *)(```|~~~)[\s\S]*?^\1\2.*$/gm, '')
    .replace(/`[^`\n]*`/g, '');
  const out: string[] = [];
  for (const m of text.matchAll(/\]\(\s*<?([^)\s>]+)/g)) {
    const href = m[1].split('#')[0];
    if (!/^[a-z][a-z0-9+.-]*:/i.test(href) && href.endsWith('.md'))
      out.push(href);
  }
  return out;
}

const PICTURES = 'pictures';
const IMAGE = /!\[([^\]]*)\]\(\s*<?([^)\s>]+)[^)]*\)|<img\b/gi;
const PICTURE_PATH = /^pictures\/[a-z0-9]+(?:-[a-z0-9]+)*\.webp$/;

// What a doc's images get wrong, and the pictures it shows. Help ships only a
// WebP of docs/pictures/, drawn in a light and a dark file (name.webp and
// name-dark.webp), with alt text.
function imageFindings(
  docs: string,
  file: string,
  body: string,
  shown: Set<string>,
): string[] {
  const findings: string[] = [];
  for (const [, alt, src] of body.matchAll(IMAGE)) {
    if (src === undefined || !PICTURE_PATH.test(src)) {
      findings.push(
        `docs/${file} has an image, which Help cannot show: only ` +
          'pictures/<name>.webp ships',
      );
      continue;
    }
    shown.add(src);
    const dark = src.replace(/\.webp$/, '-dark.webp');
    if (!alt?.trim()) {
      findings.push(`docs/${file} has a picture with no alt text: ${src}`);
    }
    if (![src, dark].every((f) => existsSync(path.join(docs, f)))) {
      findings.push(
        `docs/${file} shows ${src} and its dark twin ${dark}, but one is missing`,
      );
    }
  }
  return findings;
}

// The folder's own findings: a file that is not a WebP, one over the budget,
// and a light picture no doc shows (its dark twin goes with it).
function pictureFolderFindings(docs: string, shown: Set<string>): string[] {
  const dir = path.join(docs, PICTURES);
  if (!existsSync(dir)) return [];
  const findings: string[] = [];
  for (const name of readdirSync(dir).sort()) {
    const rel = `${PICTURES}/${name}`;
    const size = statSync(path.join(dir, name)).size;
    if (!name.endsWith('.webp')) {
      findings.push(
        `docs/${rel} is not a .webp: Help ships only WebP pictures`,
      );
    } else if (size > MAX_PICTURE_BYTES) {
      findings.push(
        `docs/${rel} is ${size} bytes (limit ${MAX_PICTURE_BYTES}): ` +
          'crop it tighter or compress it',
      );
    }
    const light = rel.replace(/-dark\.webp$/, '.webp');
    if (name.endsWith('.webp') && !shown.has(light)) {
      findings.push(`docs/${light} is shown by no doc: delete it`);
    }
  }
  return [...new Set(findings)];
}

function filesUnder(dir: string, prefix = ''): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory()
      ? filesUnder(path.join(dir, e.name), `${prefix}${e.name}/`)
      : [prefix + e.name],
  );
}

// The first run of lines under no heading that is longer than MAX_RUN, as the
// line it starts on and its length. A `#` line inside a code fence isn't one.
function longRun(text: string): { start: number; length: number } | null {
  const lines = text.split('\n');
  // A file's closing newline leaves an empty last element, not a line.
  if (lines.at(-1) === '') lines.pop();
  let start = 1;
  let fence = false;
  const run = (end: number) => ({ start, length: end - start + 1 });
  for (const [i, line] of lines.entries()) {
    if (/^\s*(```|~~~)/.test(line)) fence = !fence;
    else if (!fence && /^#{1,6} /.test(line)) {
      if (i + 1 - start > MAX_RUN) return run(i);
      start = i + 1;
    }
  }
  return lines.length - start + 1 > MAX_RUN ? run(lines.length) : null;
}

export function checkHelpDocs(root: string, lists: Lists = LISTS): string[] {
  const docs = path.join(root, 'docs');
  const written = new Set(lists.listed.map((slug) => `${slug}.md`));
  const listed = new Set([
    ...written,
    ...(lists.legacy ?? []).map((slug) => `${slug}.md`),
  ]);
  const overlap = (lists.legacy ?? []).filter((s) => written.has(`${s}.md`));
  const excluded = (file: string) =>
    lists.excluded.some((e) =>
      e.endsWith('/') ? file.startsWith(e) : file === e,
    );
  const findings: string[] = [];
  const shown = new Set<string>();
  const allFiles = filesUnder(docs).filter((f) => !f.startsWith('pictures/'));
  for (const file of allFiles.sort()) {
    if (
      (listed.has(file) && excluded(file)) ||
      overlap.some((s) => `${s}.md` === file)
    ) {
      findings.push(`docs/${file} is on both lists`);
    } else if (!listed.has(file) && !excluded(file)) {
      findings.push(`docs/${file} is on neither list`);
    }
  }
  for (const file of listed) {
    const full = path.join(docs, file);
    if (!existsSync(full)) {
      findings.push(`docs/${file} is listed but missing`);
      continue;
    }
    const body = readFileSync(full, 'utf8');
    const count = written.has(file) ? countWords(body) : 0;
    if (count > MAX_WORDS) {
      findings.push(
        `docs/${file} has ${count} words (limit ${MAX_WORDS}): ` +
          'split it into shorter pages',
      );
    }
    findings.push(...imageFindings(docs, file, body, shown));
    const long = longRun(body);
    if (long) {
      findings.push(
        `docs/${file} runs ${long.length} lines from line ${long.start} ` +
          `without a heading (limit ${MAX_RUN})`,
      );
    }
    for (const name of REAL_NAMES) {
      if (body.includes(name)) {
        findings.push(
          `docs/${file} names "${name}", a real name: use example-org/example-repo`,
        );
      }
    }
    if (OWN_ADDRESS.test(body)) {
      findings.push(
        `docs/${file} has the example address ${OWN_ADDRESS.exec(body)?.[0]}, ` +
          'use example-org/example-repo',
      );
    }
    const pinned = PINNED_SOURCE.exec(body);
    if (pinned) {
      findings.push(
        `docs/${file} links to forge source pinned to a version ` +
          `(${pinned[0].slice(1, -1)}), and a version branch drifts: drop the link`,
      );
    }
    const source = SOURCE_PATH.exec(body);
    if (source) {
      findings.push(
        `docs/${file} names the source path ${source[0]}..., which a reader ` +
          'of Help cannot open: say what it does instead',
      );
    }
    for (const href of new Set(mdLinkTargets(body))) {
      const target = path
        .normalize(path.join(path.dirname(file), href))
        .replaceAll(path.sep, '/');
      if (listed.has(target)) continue;
      findings.push(
        `docs/${file} links to ${href}, which Help does not ship: ` +
          'reword the sentence or drop the link',
      );
    }
  }
  findings.push(...pictureFolderFindings(docs, shown));
  for (const entry of lists.excluded) {
    if (!existsSync(path.join(docs, entry))) {
      findings.push(`docs/${entry} is excluded but missing`);
    }
  }
  return findings;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root =
    process.argv[2] ??
    path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
  const findings = checkHelpDocs(root);
  for (const f of findings) console.error(f);
  if (findings.length > 0) {
    console.error(
      '\nAdd each new file under docs/ to USER_DOCS or NOT_IN_HELP in ' +
        'web/src/lib/help/docs-list.ts.',
    );
    process.exit(1);
  }
}
