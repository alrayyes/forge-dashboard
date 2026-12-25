import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import path from 'node:path';

// Guards the shard wiring of ci.yml's `component-tests` job (#8676): a matrix
// that skips an index, or a total that doesn't match it, drops test files
// while every job stays green.
const doc = Bun.YAML.parse(
  readFileSync(
    path.join(import.meta.dir, '..', '.github', 'workflows', 'ci.yml'),
    'utf8',
  ),
) as {
  jobs: Record<
    string,
    {
      strategy?: { 'fail-fast'?: boolean; matrix?: { shard?: number[] } };
      steps: { run?: string; 'working-directory'?: string }[];
    }
  >;
};

const job = doc.jobs['component-tests'];
const step = job.steps.find((s) => s.run?.includes('test:components'));
const shards = job.strategy?.matrix?.shard ?? [];

test('the matrix runs every shard of the total once', () => {
  expect(shards.length).toBeGreaterThan(1);
  expect(shards).toEqual(shards.map((_, i) => i + 1));
  expect(step?.run).toBe(
    `bun run test:components --shard=${'${{ matrix.shard }}'}/${shards.length}`,
  );
});

// From the root, `bun run --filter` sits between the argument and Vitest.
test('the shard argument is passed from web/, straight to Vitest', () => {
  expect(step?.['working-directory']).toBe('web');
});

test('a failing shard leaves the others running', () => {
  expect(job.strategy?.['fail-fast']).toBe(false);
});
