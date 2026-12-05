// Which stories and component tests a push touched, for the pre-push hook.
//
//   bun scripts/changed-stories.ts [--kind=stories|components] <changed file>...
//
// Prints a single `*` instead when a stylesheet under web/src changed.
//
// Prints one repo-relative path per line. A changed story is a target, and so
// is the story beside a changed component, plus that component's
// `*.component.ts` test when it has one. The hook runs the component tests
// and the axe scan on these only. The whole catalogue stays with CI.
import { existsSync } from 'node:fs';

const LIB = 'web/src/lib/';

// A stylesheet under web/src (the global styles and the tokens) reaches every
// story, so the hook scans and tests them all. Other shared code, such as a
// helper or a store, is a CI-only catch.
export const scansAll = (changed: string[]) =>
  changed.some((f) => f.startsWith('web/src/') && f.endsWith('.css'));

export type Targets = { stories: string[]; components: string[] };

const sorted = (set: Set<string>) =>
  [...set].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

export function storyTargets(
  changed: string[],
  exists: (path: string) => boolean,
): Targets {
  const stories = new Set<string>();
  const components = new Set<string>();
  const take = (into: Set<string>, path: string) => {
    if (exists(path)) into.add(path);
  };
  for (const file of changed) {
    if (!file.startsWith(LIB)) continue;
    if (file.endsWith('.stories.svelte')) take(stories, file);
    else if (file.endsWith('.component.ts')) take(components, file);
    else if (file.endsWith('.svelte')) {
      const base = file.slice(0, -'.svelte'.length);
      take(stories, `${base}.stories.svelte`);
      take(components, `${base}.component.ts`);
    }
  }
  return { stories: sorted(stories), components: sorted(components) };
}

// The catalogue's index lists each story's file as `./src/lib/X.stories.svelte`,
// relative to web/. Keeps the entries that come from one of the given files.
export function entriesFromFiles<T extends { importPath?: string }>(
  entries: T[],
  files: string[],
): T[] {
  const wanted = new Set(files);
  return entries.filter(
    (e) =>
      e.importPath && wanted.has(`web/${e.importPath.replace(/^\.\//, '')}`),
  );
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  const kind = args.find((a) => a.startsWith('--kind='))?.slice(7);
  const files = args.filter((a) => !a.startsWith('--'));
  // `*` means every story: the callers drop their file filter.
  if (scansAll(files)) {
    console.log('*');
    process.exit(0);
  }
  const { stories, components } = storyTargets(files, existsSync);
  const out =
    kind === 'stories'
      ? stories
      : kind === 'components'
        ? components
        : [...stories, ...components];
  for (const f of out) console.log(f);
}
