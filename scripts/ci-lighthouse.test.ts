import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import path from 'node:path';

// Guards where Lighthouse runs in ci.yml. Every assertion in lighthouserc.json
// is `warn`, so a pull request run could never fail on it: the job runs on a
// push to main, where `pages` publishes its report, and not on a pull request.
type Job = { name?: string; needs?: string | string[]; if?: string };
const doc = Bun.YAML.parse(
  readFileSync(
    path.join(import.meta.dir, '..', '.github', 'workflows', 'ci.yml'),
    'utf8',
  ),
) as {
  on: Record<string, unknown>;
  jobs: Record<string, Job & { steps?: { with?: Record<string, string> }[] }>;
};
const rc = JSON.parse(
  readFileSync(path.join(import.meta.dir, '..', 'lighthouserc.json'), 'utf8'),
) as { ci: { assert: { assertions: Record<string, unknown> } } };

const needs = (job: Job): string[] =>
  Array.isArray(job.needs) ? job.needs : job.needs ? [job.needs] : [];

describe('lighthouse job placement', () => {
  test('runs only on a push, never on a pull request', () => {
    expect(doc.jobs.lighthouse.if).toContain("github.event_name == 'push'");
  });

  test('still needs the e2e area filter', () => {
    expect(doc.jobs.lighthouse.if).toContain(
      "needs.changes.outputs.e2e == 'true'",
    );
  });

  test('pages still waits for it and is main only', () => {
    expect(needs(doc.jobs.pages)).toContain('lighthouse');
    expect(doc.jobs.pages.if).toContain("github.event_name == 'push'");
    expect(doc.jobs.pages.if).toContain("github.ref == 'refs/heads/main'");
  });

  test('pages downloads the report lighthouse uploads', () => {
    const name = 'lighthouse-reports';
    const uploads = doc.jobs.lighthouse.steps?.some(
      (s) => s.with?.name === name,
    );
    const downloads = doc.jobs.pages.steps?.some((s) => s.with?.name === name);
    expect(uploads).toBe(true);
    expect(downloads).toBe(true);
  });
});

describe('ci result', () => {
  const result = doc.jobs['ci-result'];

  test('keeps the name branch protection requires', () => {
    expect(result.name).toBe('ci result');
  });

  test('waits for lighthouse and accepts it skipped', () => {
    expect(needs(result)).toContain('lighthouse');
    const text = readFileSync(
      path.join(import.meta.dir, '..', '.github', 'workflows', 'ci.yml'),
      'utf8',
    );
    expect(text).toContain('allowed-skips: ${{ toJSON(needs) }}');
  });
});

describe('lighthouserc.json', () => {
  test('every assertion is a warning, so the pull request path has nothing to gate', () => {
    const levels = Object.values(rc.ci.assert.assertions).map((v) =>
      Array.isArray(v) ? v[0] : v,
    );
    expect(levels.length).toBeGreaterThan(0);
    expect(levels.every((l) => l === 'warn')).toBe(true);
  });
});
