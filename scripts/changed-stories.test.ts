import { expect, test } from 'bun:test';
import { entriesFromFiles, scansAll, storyTargets } from './changed-stories';

// The pre-push hook runs the component tests and the axe scan for the stories
// a push touched, and leaves the whole catalogue to CI. These pin which files
// that means.

const present = new Set([
  'web/src/lib/NavPills.svelte',
  'web/src/lib/NavPills.stories.svelte',
  'web/src/lib/NoStory.svelte',
  'web/src/lib/ReadFailureAlert.svelte',
  'web/src/lib/ReadFailureAlert.stories.svelte',
  'web/src/lib/ReadFailureAlert.component.ts',
  'web/src/lib/ui/Chip.svelte',
  'web/src/lib/ui/Chip.stories.svelte',
  'web/src/lib/ui/ci-pill.component.ts',
]);
const exists = (p: string) => present.has(p);

test('a changed story file is its own target', () => {
  expect(storyTargets(['web/src/lib/NavPills.stories.svelte'], exists)).toEqual(
    { stories: ['web/src/lib/NavPills.stories.svelte'], components: [] },
  );
});

test('a changed component selects the story beside it', () => {
  expect(storyTargets(['web/src/lib/ui/Chip.svelte'], exists)).toEqual({
    stories: ['web/src/lib/ui/Chip.stories.svelte'],
    components: [],
  });
});

test('a component with a *.component.ts test selects that test too', () => {
  expect(storyTargets(['web/src/lib/ReadFailureAlert.svelte'], exists)).toEqual(
    {
      stories: ['web/src/lib/ReadFailureAlert.stories.svelte'],
      components: ['web/src/lib/ReadFailureAlert.component.ts'],
    },
  );
});

test('a changed *.component.ts is its own target', () => {
  expect(storyTargets(['web/src/lib/ui/ci-pill.component.ts'], exists)).toEqual(
    { stories: [], components: ['web/src/lib/ui/ci-pill.component.ts'] },
  );
});

test('a component with no story selects nothing', () => {
  expect(storyTargets(['web/src/lib/NoStory.svelte'], exists)).toEqual({
    stories: [],
    components: [],
  });
});

test('a deleted story or component selects nothing', () => {
  expect(
    storyTargets(
      ['web/src/lib/Gone.stories.svelte', 'web/src/lib/Gone.svelte'],
      exists,
    ),
  ).toEqual({ stories: [], components: [] });
});

test('files outside web/src/lib, and plain modules, select nothing', () => {
  expect(
    storyTargets(
      [
        'README.md',
        'web/src/routes/+page.svelte',
        'web/src/lib/action-error.ts',
        'web/src/lib/NavPills.test.ts',
        'scripts/changed-stories.ts',
      ],
      exists,
    ),
  ).toEqual({ stories: [], components: [] });
});

test('a story and its component together give the story once, sorted', () => {
  expect(
    storyTargets(
      [
        'web/src/lib/ui/Chip.svelte',
        'web/src/lib/NavPills.svelte',
        'web/src/lib/NavPills.stories.svelte',
        'web/src/lib/ui/Chip.stories.svelte',
      ],
      exists,
    ),
  ).toEqual({
    stories: [
      'web/src/lib/NavPills.stories.svelte',
      'web/src/lib/ui/Chip.stories.svelte',
    ],
    components: [],
  });
});

test('entriesFromFiles keeps the index entries that come from the files', () => {
  const entries = [
    { id: 'a--one', importPath: './src/lib/A.stories.svelte' },
    { id: 'a--two', importPath: './src/lib/A.stories.svelte' },
    { id: 'b--one', importPath: './src/lib/ui/B.stories.svelte' },
  ];
  expect(
    entriesFromFiles(entries, ['web/src/lib/A.stories.svelte']).map(
      (e) => e.id,
    ),
  ).toEqual(['a--one', 'a--two']);
  expect(entriesFromFiles(entries, [])).toEqual([]);
});

// A custom property or a global rule can drop a button below contrast without
// touching a story, so the stylesheets are inputs of every story.
test('a changed stylesheet under web/src means every story is scanned', () => {
  expect(scansAll(['web/src/style.css'])).toBe(true);
  expect(scansAll(['web/src/lib/ui/tokens.css'])).toBe(true);
  expect(scansAll(['README.md', 'web/src/lib/NavPills.svelte'])).toBe(false);
  expect(scansAll(['web/static/robots.txt', 'docs/x.css'])).toBe(false);
});
