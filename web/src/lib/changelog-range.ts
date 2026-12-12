// What changed from one release to a later one, as one set of notes: the
// entries of every release after `from` up to `to`, under one heading per
// kind and with no release headings (#7114).

type Release = { version: string; notes: string };

// The order release-please writes them in; other headings follow as met.
const FIRST = ['⚠ BREAKING CHANGES', 'Features', 'Bug Fixes'];

// Adds each line of a release's notes under the heading it is written under.
function collect(notes: string, sections: Map<string, string[]>): void {
  let lines = sections.get('');
  for (const line of notes.split('\n')) {
    const heading = /^### (.+?)\s*$/.exec(line)?.[1];
    if (heading) {
      lines = sections.get(heading) ?? [];
      sections.set(heading, lines);
    } else if (line.trim()) {
      lines?.push(line);
    }
  }
}

export function changesBetween(
  releases: readonly Release[],
  from: string,
  to: string,
): string | null {
  // Newest first, so the range runs from `to` down to just before `from`.
  const newest = releases.findIndex((r) => r.version === to);
  const loaded = releases.findIndex((r) => r.version === from);
  if (newest < 0 || loaded < 0 || newest >= loaded) return null;

  const sections = new Map<string, string[]>([['', []]]);
  for (const heading of FIRST) sections.set(heading, []);
  for (const release of releases.slice(newest, loaded)) {
    collect(release.notes, sections);
  }
  return [...sections]
    .filter(([, lines]) => lines.length > 0)
    .map(([heading, lines]) =>
      heading ? `### ${heading}\n\n${lines.join('\n')}` : lines.join('\n'),
    )
    .join('\n\n');
}
