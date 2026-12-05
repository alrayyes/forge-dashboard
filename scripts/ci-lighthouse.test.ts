import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import path from 'node:path';

// Guards where Lighthouse runs in ci.yml. Every assertion in lighthouserc.json
// is `warn`, so a pull request run could never fail on it: the job runs on a
// push to main, where `pages` publishes its report, and not on a pull request.
type Step = { uses?: string; with?: Record<string, string> };
type Job = {
  name?: string;
  needs?: string | string[];
  if?: string;
  steps?: Step[];
};
const doc = Bun.YAML.parse(
  readFileSync(
    path.join(import.meta.dir, '..', '.github', 'workflows', 'ci.yml'),
    'utf8',
  ),
) as {
  on: Record<string, unknown>;
  jobs: Record<string, Job>;
};
const rc = JSON.parse(
  readFileSync(path.join(import.meta.dir, '..', 'lighthouserc.json'), 'utf8'),
) as { ci: { assert: { assertions: Record<string, unknown> } } };

const needs = (job: Job): string[] =>
  Array.isArray(job.needs) ? job.needs : job.needs ? [job.needs] : [];

describe('lighthouse job placement', () => {
  test('runs only on a push, never on a pull request, and keeps the e2e area filter', () => {
    expect(doc.jobs.lighthouse.if).toBe(
      "github.event_name == 'push' && needs.changes.outputs.e2e == 'true'",
    );
  });

  test('pages still waits for it and is main only', () => {
    expect(needs(doc.jobs.pages)).toContain('lighthouse');
    expect(doc.jobs.pages.if).toBe(
      "github.event_name == 'push' && github.ref == 'refs/heads/main'",
    );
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
    const allGreen = result.steps?.find((s) =>
      s.uses?.startsWith('re-actors/alls-green@'),
    );
    // biome-ignore lint/suspicious/noTemplateCurlyInString: an Actions expression, not a template
    expect(allGreen?.with?.['allowed-skips']).toBe('${{ toJSON(needs) }}');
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
