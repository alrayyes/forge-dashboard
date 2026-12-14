// Help ships the end-user docs inside the app (#6852), so every file under
// docs/ needs a decision: USER_DOCS (shipped) or NOT_IN_HELP (not), both in
// web/src/lib/help/docs-list.ts. Also fails on an image in a shipped doc,
// which Help can't show yet, and a shipped doc with a run of more than
// MAX_RUN lines under no heading, since Help's outline lists headings (#7437).
// Run by `bun run lint:help`, lefthook and ci.yml;
// its test is check-help-docs.test.ts.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { NOT_IN_HELP, USER_DOCS } from '../web/src/lib/help/docs-list';

export interface Lists {
  listed: readonly string[];
  excluded: readonly string[];
}

// The longest run of lines a shipped doc may have without a heading.
export const MAX_RUN = 150;

// Docs not yet split into sections, by file name. Each is removed as its
// headings land; the list is meant to end up empty. #7437
const NOT_YET_SECTIONED: ReadonlySet<string> = new Set([
  'webhooks.md',
  'main-branches.md',
  'pull-request-pages.md',
  'pull-request-actions.md',
  'live-updates.md',
  'rate-limits.md',
]);

const LISTS: Lists = {
  listed: USER_DOCS.map((d) => d.slug),
  excluded: NOT_IN_HELP,
};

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
  const listed = new Set(lists.listed.map((slug) => `${slug}.md`));
  const excluded = (file: string) =>
    lists.excluded.some((e) =>
      e.endsWith('/') ? file.startsWith(e) : file === e,
    );
  const findings: string[] = [];
  for (const file of filesUnder(docs).sort()) {
    if (listed.has(file) && excluded(file)) {
      findings.push(`docs/${file} is on both lists`);
    } else if (!listed.has(file) && !excluded(file)) {
      findings.push(`docs/${file} is on neither list`);
    }
  }
  for (const file of listed) {
    const full = path.join(docs, file);
    if (!existsSync(full)) {
      findings.push(`docs/${file} is listed but missing`);
    } else if (/!\[|<img\b/i.test(readFileSync(full, 'utf8'))) {
      findings.push(`docs/${file} has an image, which Help cannot show yet`);
    } else {
      const long = NOT_YET_SECTIONED.has(file)
        ? null
        : longRun(readFileSync(full, 'utf8'));
      if (long) {
        findings.push(
          `docs/${file} runs ${long.length} lines from line ${long.start} ` +
            `without a heading (limit ${MAX_RUN})`,
        );
      }
    }
  }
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
