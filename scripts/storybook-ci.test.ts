import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { VARIANTS } from './storybook-shots';

// Guards how ci.yml shares the Storybook axe scan out (#9144): a matrix
// missing a size leaves that size unscanned while every job stays green.
const doc = Bun.YAML.parse(
  readFileSync(
    path.join(import.meta.dir, '..', '.github', 'workflows', 'ci.yml'),
    'utf8',
  ),
) as {
  jobs: Record<
    string,
    {
      if?: string;
      strategy?: { 'fail-fast'?: boolean; matrix?: { variant?: string[] } };
      steps: { run?: string }[];
    }
  >;
};

const scan = doc.jobs.storybook;
const pictures = doc.jobs['storybook-screenshots'];
const run = (job: typeof scan) =>
  job.steps.find((s) => s.run?.includes('storybook:screenshots'))?.run;

test('a pull request scans every size, one job each', () => {
  expect(scan.strategy?.matrix?.variant).toEqual(VARIANTS.map((v) => v.name));
  expect(scan.strategy?.['fail-fast']).toBe(false);
  expect(run(scan)).toBe(
    `bun run storybook:screenshots --axe-only --variant=${'${{ matrix.variant }}'}`,
  );
});

// The screenshots job runs the same scan, so a push needs no second one.
test('a push is scanned once, by the screenshots job', () => {
  expect(scan.if).toContain("github.event_name == 'pull_request'");
  expect(pictures.if).toContain("github.event_name == 'push'");
  expect(run(pictures)).toBe('bun run storybook:screenshots');
});
