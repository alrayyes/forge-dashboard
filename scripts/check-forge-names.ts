// Outside connection settings and setup, the web app decides nothing from a
// forge's name: the API sends the fact (the forge-agnostic part of the
// split-frontend-by-feature change). Many lines still do, so this is a ratchet:
// scripts/forge-names-baseline.json holds how many lines in each file name a
// forge or product today. A file may not gain one, a new file may not have
// one, and a count that fell must be written down so it can't creep back.
// `bun scripts/check-forge-names.ts --update` rewrites the baseline.
// Run by `bun run lint:forges` (lefthook, ci.yml).
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Identifiers and product names, in any case: github, forgejo, gitea, and the
// short forms GH and FJ as whole words.
const NAME = /github|forgejo|gitea|\b(?:GH|FJ)\b/i;

// The two folders the design lists, the pages that are prose about the
// products, and files that aren't shipped code.
const EXEMPT = [
  /^web\/src\/lib\/features\/connections\//,
  /^web\/src\/routes\/setup\//,
  /^web\/src\/routes\/\(app\)\/(privacy|disclaimer)\//,
  /\.(test|spec)\.[cm]?[jt]s$/,
  /\.stories\.(svelte|[jt]s)$/,
  /\.d\.ts$/,
  // Reads this project's own release links, which live on GitHub: there is no
  // API answer to take the forge from on the public changelog page.
  /^web\/src\/lib\/changelog-references\.ts$/,
  // Test data, named one by one so a shipped file can't slip through.
  /^web\/src\/lib\/(forge-labels|features\/rows\/pull-row)-fixture\.ts$/,
];

const SOURCE = /\.(ts|js|svelte)$/;

export const BASELINE = 'scripts/forge-names-baseline.json';

export function isExempt(file: string): boolean {
  return EXEMPT.some((re) => re.test(file));
}

export function countForgeNames(text: string): number {
  return text.split('\n').filter((line) => NAME.test(line)).length;
}

export function scanFiles(root: string): Record<string, number> {
  const out: Record<string, number> = {};
  const walk = (dir: string) => {
    for (const entry of readdirSync(path.join(root, dir), {
      withFileTypes: true,
    })) {
      const rel = `${dir}/${entry.name}`;
      if (entry.isDirectory()) walk(rel);
      else if (SOURCE.test(entry.name) && !isExempt(rel)) {
        const n = countForgeNames(readFileSync(path.join(root, rel), 'utf8'));
        if (n > 0) out[rel] = n;
      }
    }
  };
  walk('web/src');
  return out;
}

export function compare(
  counts: Record<string, number>,
  baseline: Record<string, number>,
): { failures: string[]; stale: string[] } {
  const failures: string[] = [];
  const stale: string[] = [];
  for (const [file, n] of Object.entries(counts)) {
    const allowed = baseline[file] ?? 0;
    if (n > allowed) {
      failures.push(
        `${file}: ${n} ${n === 1 ? 'line names' : 'lines name'} a forge, the baseline allows ${allowed}`,
      );
    }
  }
  for (const [file, allowed] of Object.entries(baseline)) {
    const n = counts[file] ?? 0;
    if (n < allowed) stale.push(`${file}: ${n} now, baseline says ${allowed}`);
  }
  return {
    failures: failures.sort((a, b) => a.localeCompare(b)),
    stale: stale.sort((a, b) => a.localeCompare(b)),
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
  const counts = scanFiles(root);
  const sorted = Object.fromEntries(
    Object.entries(counts).sort(([a], [b]) => a.localeCompare(b)),
  );
  if (process.argv.includes('--update')) {
    writeFileSync(
      path.join(root, BASELINE),
      `${JSON.stringify(sorted, null, 2)}\n`,
    );
    console.log(`wrote ${BASELINE}`);
  } else {
    const baseline = JSON.parse(
      readFileSync(path.join(root, BASELINE), 'utf8'),
    ) as Record<string, number>;
    const { failures, stale } = compare(counts, baseline);
    for (const f of failures) console.error(f);
    for (const s of stale) console.error(`${s} (lower the baseline)`);
    if (failures.length || stale.length) {
      console.error(
        '\nOutside connection settings and setup, nothing decides from a ' +
          "forge's name: have the API send the fact. If lines went away, run " +
          '`bun scripts/check-forge-names.ts --update`.',
      );
      process.exit(1);
    }
  }
}
