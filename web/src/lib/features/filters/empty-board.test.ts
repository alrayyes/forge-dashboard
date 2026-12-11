import { expect, test } from 'bun:test';
import type { FilterChip } from './active-filters.js';
import { pageCauses } from './empty-board.svelte.js';

const chip = (label: string): FilterChip =>
  ({ label, clear: () => {} }) as unknown as FilterChip;

test('a title search is named after the chips, with its own reset', () => {
  const causes = pageCauses([chip('Author ryan')], 'build');
  expect(causes.map((c) => c.label)).toEqual(['Author ryan', 'Title "build"']);
  expect(causes[1]?.reset).toBe('Clear title search');
});

test('no title adds no cause', () => {
  expect(pageCauses([chip('Author ryan')])).toHaveLength(1);
  expect(pageCauses([chip('Author ryan')], '')).toHaveLength(1);
});
