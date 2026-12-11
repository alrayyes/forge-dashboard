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

const issue = (title: string, housekeeping = false) =>
  ({
    forge: 'forgejo',
    repo: 'acme/a',
    title,
    author: 'ryan',
    labels: [],
    housekeeping,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  }) as never;

const rules = (over: Record<string, unknown> = {}) => ({
  items: [issue('Dependency Dashboard', true), issue('chore: bump')],
  shared: {},
  rules: { hideDependencyDashboard: '1', hideTitleRegex: '^chore' },
  settingsHideDependencyDashboard: false,
  settingsIgnoreTitles: false,
  ...over,
});

test('the issue rules that hide an issue are named, each with a reset', () => {
  const causes = pageCauses([], '', rules());
  expect(causes.map((c) => c.reset)).toEqual([
    'Show dependency dashboards',
    'Clear hidden-title pattern',
  ]);
});

test('a rule that hides nothing is not named', () => {
  const causes = pageCauses([], '', rules({ items: [issue('real bug')] }));
  expect(causes).toEqual([]);
});

test('a rule the settings apply points to the settings', () => {
  const causes = pageCauses(
    [],
    '',
    rules({
      settingsHideDependencyDashboard: true,
      settingsIgnoreTitles: true,
    }),
  );
  expect(causes.map((c) => c.reset)).toEqual([
    'Open Settings',
    'Open Settings',
  ]);
  expect(causes[0]?.label).toContain('your settings');
});
