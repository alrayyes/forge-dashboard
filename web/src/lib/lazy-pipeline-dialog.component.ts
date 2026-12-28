import * as svelte from 'svelte';
import { expect, test, vi } from 'vitest';
import { lazyPipelineDialog } from './lazy-pipeline-dialog.svelte.js';

// What a press does before the pipeline dialog has arrived (#8706).

vi.mock('svelte', async (original) => {
  const real = await original<typeof import('svelte')>();
  return { ...real, onMount: vi.fn(), tick: vi.fn(real.tick) };
});

test('only the last of the presses that waited opens', async () => {
  const pipeline = lazyPipelineDialog(() => false);
  const open = vi.fn();

  const first = pipeline.ready(open, 1);
  const second = pipeline.ready(open, 2);
  await Promise.all([first, second]);

  expect(open.mock.calls).toEqual([[2]]);
});

test('a failed load fails the press, and the next one tries again', async () => {
  const pipeline = lazyPipelineDialog(() => false);
  const open = vi.fn();
  vi.mocked(svelte.tick).mockImplementationOnce(() =>
    Promise.reject(new Error('load failed')),
  );

  await expect(pipeline.ready(open, 1)).rejects.toThrow('load failed');
  await pipeline.ready(open, 2);

  expect(open.mock.calls).toEqual([[2]]);
});
