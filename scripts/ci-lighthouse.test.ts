import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import path from 'node:path';

// Guards where Lighthouse runs in ci.yml. Every assertion in lighthouserc.json
// is `warn`, so a pull request run could never fail on it: the job runs on a
// push to main, where `pages` publishes its report, and not on a pull request.
type Step = {
  uses?: string;
  run?: string;
  with?: Record<string, unknown>;
  env?: Record<string, string>;
};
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

describe('the scheduled lighthouse workflow', () => {
  const load = () =>
    Bun.YAML.parse(
      readFileSync(
        path.join(
          import.meta.dir,
          '..',
          '.github',
          'workflows',
          'lighthouse.yml',
        ),
        'utf8',
      ),
    ) as {
      on: { schedule?: { cron: string }[] } & Record<string, unknown>;
      permissions?: Record<string, string>;
      jobs: Record<string, Job>;
    };
  const isUpload = (s: Step) =>
    s.uses?.startsWith('actions/upload-artifact@') ?? false;

  test('runs weekly and by hand, and on nothing else', () => {
    const { on } = load();
    expect(Object.keys(on).sort()).toEqual(['schedule', 'workflow_dispatch']);
    expect(on.schedule).toHaveLength(1);
    expect(on.schedule?.[0]?.cron).toMatch(/^\d+ \d+ \* \* [0-6]$/);
  });

  test('runs the audit alone, with a read-only token', () => {
    const wf = load();
    expect(Object.keys(wf.jobs)).toEqual(['lighthouse']);
    expect(wf.permissions).toEqual({ contents: 'read' });
  });

  // The two copies must audit the same way, or their scores can't be compared.
  test("builds and audits with the same steps as ci.yml's job", () => {
    const steps = (job?: Job) => job?.steps?.filter((s) => !isUpload(s));
    expect(steps(load().jobs.lighthouse)).toEqual(steps(doc.jobs.lighthouse));
  });

  test('keeps the reports for 7 days, and fails when there are none', () => {
    const upload = load().jobs.lighthouse?.steps?.find(isUpload);
    expect(upload?.with).toEqual({
      name: 'lighthouse-reports',
      path: '.lighthouseci',
      'include-hidden-files': true,
      'if-no-files-found': 'error',
      'retention-days': 7,
    });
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
