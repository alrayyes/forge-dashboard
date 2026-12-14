// Help ships the end-user docs inside the app (#6852), so every file under
// docs/ needs a decision: USER_DOCS (shipped) or NOT_IN_HELP (not), both in
// web/src/lib/help/docs-list.ts. Also fails on an image in a shipped doc,
// which Help can't show yet, and on a link to a .md file Help doesn't ship,
// which would show as plain text (#7438). Run by `bun run lint:help`, lefthook and ci.yml;
// its test is check-help-docs.test.ts.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ALLOWED_DEAD_LINKS, NOT_IN_HELP, USER_DOCS } from '../web/src/lib/help/docs-list';

export interface Lists {
  listed: readonly string[];
  excluded: readonly string[];
  /** "doc.md -> target.md" pairs that may link to an unshipped doc. */
  allowedLinks?: readonly string[];
}

const LISTS: Lists = {
  listed: USER_DOCS.map((d) => d.slug),
  excluded: NOT_IN_HELP,
  allowedLinks: ALLOWED_DEAD_LINKS,
};

// Links to a .md file, without code fences and inline code, which are text.
function mdLinkTargets(body: string): string[] {
  const text = body.replace(/^( *)(```|~~~)[\s\S]*?^\1\2.*$/gm, '').replace(/`[^`\n]*`/g, '');
  const out: string[] = [];
  for (const m of text.matchAll(/\]\(\s*<?([^)\s>]+)/g)) {
    const href = m[1].split('#')[0];
    if (!/^[a-z][a-z0-9+.-]*:/i.test(href) && href.endsWith('.md')) out.push(href);
  }
  return out;
}

function filesUnder(dir: string, prefix = ''): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory()
      ? filesUnder(path.join(dir, e.name), `${prefix}${e.name}/`)
      : [prefix + e.name],
  );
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
      continue;
    }
    const body = readFileSync(full, 'utf8');
    if (/!\[|<img\b/i.test(body)) {
      findings.push(`docs/${file} has an image, which Help cannot show yet`);
    }
    const allowed = new Set(lists.allowedLinks ?? []);
    for (const href of new Set(mdLinkTargets(body))) {
      const target = path
        .normalize(path.join(path.dirname(file), href))
        .replaceAll(path.sep, '/');
      if (listed.has(target) || allowed.has(`${file} -> ${target}`)) continue;
      findings.push(
        `docs/${file} links to ${href}, which Help does not ship: ` +
          'reword the sentence or drop the link',
      );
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
