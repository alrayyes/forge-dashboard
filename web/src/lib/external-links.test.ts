import { expect, test } from 'bun:test';
import path from 'node:path';

// An installed app has no browser bar, so a link off the dashboard opens
// outside it (#6846). The GitHub App install link is the exception: it comes
// back to the page it left, and it has no literal address.
const root = path.join(import.meta.dir, '..');

test('every link written to another site opens in a new tab', async () => {
  const offenders: string[] = [];
  for await (const file of new Bun.Glob('**/*.svelte').scan(root)) {
    // Stories hold made-up bodies, not links the app draws.
    if (file.endsWith('.stories.svelte')) continue;
    const source = await Bun.file(path.join(root, file)).text();
    for (const [tag] of source.matchAll(/<a\s+[^<]*?href="https?:[^<]*?>/g)) {
      if (!tag.includes('target="_blank"')) offenders.push(`${file}: ${tag}`);
    }
  }

  expect(offenders).toEqual([]);
});
