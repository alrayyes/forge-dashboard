// Names the e2e specs that failed and then passed on their retry. CI retries
// once, so a green run can hide a test that is red one run in six; this puts
// the names on the run summary before they go red on someone else's change.
//
//   PLAYWRIGHT_JSON_OUTPUT_NAME=e2e.json bunx playwright merge-reports \
//     --reporter json ./all-blob-reports
//   bun scripts/e2e-flaky.ts e2e.json   # markdown on stdout
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

interface Spec {
  title: string;
  file: string;
  line: number;
  tests: { projectName?: string; status: string }[];
}
interface Suite {
  specs?: Spec[];
  suites?: Suite[];
}
export interface Report {
  suites: Suite[];
}

// Playwright marks a test `flaky` when a retry passed after a failure.
export function flaky(report: Report): string[] {
  const names: string[] = [];
  const walk = (suite: Suite) => {
    for (const spec of suite.specs ?? []) {
      if (spec.tests.some((t) => t.status === 'flaky')) {
        names.push(`tests/${spec.file}:${spec.line} ${spec.title}`);
      }
    }
    for (const s of suite.suites ?? []) walk(s);
  };
  for (const s of report.suites) walk(s);
  return [...new Set(names)].sort((a, b) => a.localeCompare(b));
}

export function summary(names: string[]): string {
  if (names.length === 0) return '';
  return [
    `### e2e: ${names.length} test(s) passed only on retry`,
    '',
    'Each failed first and passed second. Find the cause; do not raise the retries.',
    '',
    ...names.map((n) => `- ${n}`),
    '',
  ].join('\n');
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const file = process.argv[2];
  if (!file) {
    console.error('usage: bun scripts/e2e-flaky.ts <report.json>');
    process.exit(2);
  }
  process.stdout.write(
    summary(flaky(JSON.parse(readFileSync(file, 'utf8')) as Report)),
  );
}
