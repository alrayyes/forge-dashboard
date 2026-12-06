// The mocks that already disagree with api/openapi.yaml, per spec file, in
// tests/mock-spec-baseline.json. A spec may mock a response listed there;
// any other mismatch fails the test (tests/validated-playwright.ts), so the
// list can only shrink by hand-fixing a mock and run `update`.
//
//   MOCK_SPEC_RECORD=1 bunx playwright test --reporter=json > report.json
//   bun scripts/mock-spec-baseline.ts update report.json
//   bun scripts/mock-spec-baseline.ts check report.json
//
// `update` rewrites the entries of every spec file the report covers and
// leaves the others as they are, so a partial run can't drop an entry.
// `check` fails on an entry that a spec which ran no longer produces, so a
// fixed mock has to leave the list; CI runs it on the merged shard reports.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export type Baseline = Record<string, string[]>;

interface Suite {
  file?: string;
  specs?: { file: string; tests: { annotations: Annotation[] }[] }[];
  suites?: Suite[];
}
interface Annotation {
  type: string;
  description?: string;
}
export interface Report {
  suites: Suite[];
}

export function collect(report: Report): {
  ran: Set<string>;
  found: Baseline;
} {
  const ran = new Set<string>();
  const found: Baseline = {};
  const walk = (suite: Suite) => {
    for (const spec of suite.specs ?? []) {
      const file = `tests/${spec.file}`;
      ran.add(file);
      for (const t of spec.tests) {
        for (const a of t.annotations) {
          if (a.type === 'mock-spec' && a.description) {
            found[file] = [...(found[file] ?? []), a.description];
          }
        }
      }
    }
    for (const s of suite.suites ?? []) walk(s);
  };
  for (const s of report.suites) walk(s);
  return { ran, found };
}

export function merge(
  old: Baseline,
  found: Baseline,
  ran: Set<string>,
  exists: (file: string) => boolean = () => true,
): Baseline {
  const next: Baseline = {};
  const files = new Set([...Object.keys(old), ...Object.keys(found)]);
  for (const file of [...files].sort((a, b) => a.localeCompare(b))) {
    // A spec that was deleted or renamed takes its entries with it.
    if (!exists(file)) continue;
    const keys = ran.has(file) ? (found[file] ?? []) : (old[file] ?? []);
    const unique = [...new Set(keys)].sort((a, b) => a.localeCompare(b));
    if (unique.length > 0) next[file] = unique;
  }
  return next;
}

// Entries of specs that ran and no longer produce them.
export function stale(
  baseline: Baseline,
  found: Baseline,
  ran: Set<string>,
): string[] {
  return Object.entries(baseline).flatMap(([file, keys]) =>
    ran.has(file)
      ? keys
          .filter((k) => !(found[file] ?? []).includes(k))
          .map((k) => `${file}: ${k}`)
      : [],
  );
}

export function size(baseline: Baseline): number {
  return Object.values(baseline).reduce((n, keys) => n + keys.length, 0);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
  const file = path.join(root, 'tests', 'mock-spec-baseline.json');
  const [mode, reportFile] = process.argv.slice(2);
  if ((mode !== 'update' && mode !== 'check') || !reportFile) {
    console.error(
      'usage: bun scripts/mock-spec-baseline.ts update|check <report.json>',
    );
    process.exit(2);
  }
  const old = JSON.parse(readFileSync(file, 'utf8')) as Baseline;
  const { ran, found } = collect(
    JSON.parse(readFileSync(reportFile, 'utf8')) as Report,
  );
  if (mode === 'check') {
    if (ran.size === 0) {
      console.error('the report has no specs in it');
      process.exit(1);
    }
    const gone = stale(old, found, ran);
    for (const g of gone) console.error(g);
    if (gone.length > 0) {
      console.error(
        `\n${gone.length} baseline entries are no longer needed: run ` +
          '`bun scripts/mock-spec-baseline.ts update <report.json>` ' +
          '(see CONTRIBUTING.md) and commit the shorter list.',
      );
      process.exit(1);
    }
  } else {
    const next = merge(old, found, ran, (f) => existsSync(path.join(root, f)));
    writeFileSync(file, `${JSON.stringify(next, null, 2)}\n`);
    console.log(`baseline: ${size(old)} -> ${size(next)} entries`);
  }
}
