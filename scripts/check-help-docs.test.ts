import { afterEach, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  checkHelpDocs,
  countWords,
  MAX_PICTURE_BYTES,
} from './check-help-docs.ts';

const roots: string[] = [];
afterEach(() => {
  for (const r of roots.splice(0)) rmSync(r, { recursive: true, force: true });
});

function repo(files: Record<string, string>): string {
  const root = mkdtempSync(path.join(tmpdir(), 'help-docs-'));
  roots.push(root);
  for (const [name, body] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
    writeFileSync(path.join(root, name), body);
  }
  return root;
}

const lists = { listed: ['a'], excluded: ['dev.md', 'adr/'] };
const good = { 'docs/a.md': '# A', 'docs/dev.md': '', 'docs/adr/1.md': '' };

describe('check-help-docs', () => {
  test('passes when every file is on one list', () => {
    expect(checkHelpDocs(repo(good), lists)).toEqual([]);
  });

  test('fails on a new doc that is on neither list', () => {
    const root = repo({ ...good, 'docs/new.md': '' });
    expect(checkHelpDocs(root, lists)).toEqual([
      'docs/new.md is on neither list',
    ]);
  });

  test('fails on a listed or excluded entry that is gone', () => {
    const root = repo({ 'docs/adr/1.md': '' });
    expect(checkHelpDocs(root, lists)).toEqual([
      'docs/a.md is listed but missing',
      'docs/dev.md is excluded but missing',
    ]);
  });

  test('fails on a file that is on both lists', () => {
    const root = repo(good);
    expect(
      checkHelpDocs(root, {
        listed: ['a'],
        excluded: ['a.md', 'dev.md', 'adr/'],
      }),
    ).toEqual(['docs/a.md is on both lists']);
  });

  // Only a picture of docs/pictures/ ships, so any other would show as bare
  // alt text.
  test('fails on an image that is not a picture of docs/pictures', () => {
    const root = repo({ ...good, 'docs/a.md': '![x](screenshots/x.png)' });
    expect(checkHelpDocs(root, lists)).toEqual([
      'docs/a.md has an image, which Help cannot show: only ' +
        'pictures/<name>.webp ships',
    ]);
  });

  // An unshipped doc renders as plain text, so the link points nowhere (#7438).
  test('fails on a link to a doc Help does not ship', () => {
    const root = repo({
      ...good,
      'docs/a.md': 'See [Dev](dev.md#x) and [the design](../ARCHITECTURE.md).',
    });
    expect(checkHelpDocs(root, lists)).toEqual([
      'docs/a.md links to dev.md, which Help does not ship: reword the sentence or drop the link',
      'docs/a.md links to ../ARCHITECTURE.md, which Help does not ship: reword the sentence or drop the link',
    ]);
  });

  test('passes on a link to a shipped doc, a web page or an anchor', () => {
    const root = repo({
      ...good,
      'docs/a.md':
        '[me](a.md#top) [it](./a.md) [web](https://x.test/y.md) [h](#z)',
    });
    expect(checkHelpDocs(root, lists)).toEqual([]);
  });

  test('ignores a link written inside a code fence or inline code', () => {
    const root = repo({
      ...good,
      'docs/a.md': '`[x](dev.md)`\n\n```md\n[x](dev.md)\n```\n',
    });
    expect(checkHelpDocs(root, lists)).toEqual([]);
  });

  // A reader of Help can't open the repository, so a source path is a dead
  // end. A forge's own URL and a build command are not repo paths. #7456
  describe('source paths', () => {
    const doc = (body: string) =>
      repo({ ...good, 'docs/a.md': `# A\n${body}` });

    test.each([
      'see `internal/dashboard/row_claim.go`',
      'the codes are in `api/openapi.yaml`',
      'it lives in `web/src/lib/wait-chip.ts`',
      'run by cmd/forge-dashboard',
      'the file internal/auth in prose',
    ])('fails on a repo source path: %s', (body) => {
      const found = checkHelpDocs(doc(body), lists);
      expect(found).toHaveLength(1);
      expect(found[0]).toStartWith('docs/a.md names the source path ');
    });

    test('passes on a forge URL, a build command and plain words', () => {
      const body =
        '[type](https://codeberg.org/forgejo/forgejo/src/tag/v1/modules/type.go)\n' +
        '`go build ./cmd/forge-dashboard`\nThe internal state, a web source.';
      expect(checkHelpDocs(doc(body), lists)).toEqual([]);
    });

    test('does not check a doc that is not shipped', () => {
      const root = repo({ ...good, 'docs/dev.md': 'see internal/auth/x.go' });
      expect(checkHelpDocs(root, lists)).toEqual([]);
    });
  });

  // Help's outline lists headings, so a long run without one hides the topic
  // from it and gives it no anchor. #7437
  describe('headings', () => {
    const prose = (n: number) => Array(n).fill('words').join('\n');

    test('fails on a listed doc with a run over 150 lines without a heading', () => {
      const root = repo({ ...good, 'docs/a.md': `# A\n${prose(151)}` });
      expect(checkHelpDocs(root, lists)).toEqual([
        'docs/a.md runs 152 lines from line 1 without a heading (limit 150)',
      ]);
    });

    test('allows a final run of exactly 150 lines, and fails at 151', () => {
      const ok = repo({ ...good, 'docs/a.md': `# A\n${prose(149)}` });
      expect(checkHelpDocs(ok, lists)).toEqual([]);
      const long = repo({ ...good, 'docs/a.md': `# A\n${prose(150)}` });
      expect(checkHelpDocs(long, lists)).toEqual([
        'docs/a.md runs 151 lines from line 1 without a heading (limit 150)',
      ]);
    });

    test('allows a run of exactly 150 lines before a heading, and fails at 151', () => {
      const ok = repo({ ...good, 'docs/a.md': `# A\n${prose(149)}\n## B` });
      expect(checkHelpDocs(ok, lists)).toEqual([]);
      const long = repo({ ...good, 'docs/a.md': `# A\n${prose(150)}\n## B` });
      expect(checkHelpDocs(long, lists)).toEqual([
        'docs/a.md runs 151 lines from line 1 without a heading (limit 150)',
      ]);
    });

    test('does not count the newline that ends a file as a line', () => {
      const root = repo({ ...good, 'docs/a.md': `# A\n${prose(149)}\n` });
      expect(checkHelpDocs(root, lists)).toEqual([]);
    });

    test('passes when a heading breaks the run', () => {
      const body = `# A\n${prose(100)}\n## B\n${prose(100)}`;
      const root = repo({ ...good, 'docs/a.md': body });
      expect(checkHelpDocs(root, lists)).toEqual([]);
    });

    test('ignores a # line inside a code fence', () => {
      const body = `# A\n${prose(100)}\n\`\`\`sh\n## not a heading\n\`\`\`\n${prose(100)}`;
      const root = repo({ ...good, 'docs/a.md': body });
      expect(checkHelpDocs(root, lists)).toHaveLength(1);
    });

    test('does not check a doc that is not shipped', () => {
      const root = repo({ ...good, 'docs/dev.md': prose(400) });
      expect(checkHelpDocs(root, lists)).toEqual([]);
    });
  });

  // Help ships to every user of a public repo, so a shipped doc names no real
  // account, repository or address of the owner, and links no forge source
  // pinned to a version, which drifts and 404s. #7439
  describe('private names and pinned source links', () => {
    const only = (body: string) => repo({ ...good, 'docs/a.md': body });

    test('fails on a name from the denylist', () => {
      expect(checkHelpDocs(only('See hush-hush.'), lists)).toEqual([
        'docs/a.md names "hush-hush", a real name: use example-org/example-repo',
      ]);
      expect(
        checkHelpDocs(only('On forge-dashboard-e2e-fixture.'), lists),
      ).toEqual([
        'docs/a.md names "forge-dashboard-e2e-fixture", a real name: use example-org/example-repo',
      ]);
    });

    test("fails on an example address in the owner's account", () => {
      const root = only('Open `?pr=github/alrayyes/other/12`.');
      expect(checkHelpDocs(root, lists)).toEqual([
        'docs/a.md has the example address github/alrayyes/, use example-org/example-repo',
      ]);
    });

    test('allows a link to the project itself and a generic example', () => {
      const root = only(
        '[it](https://github.com/alrayyes/forge-dashboard) `?pr=github/example-org/example-repo/12`',
      );
      expect(checkHelpDocs(root, lists)).toEqual([]);
    });

    test('fails on a forge source link pinned to a version', () => {
      const root = only(
        '[types](https://codeberg.org/forgejo/forgejo/src/branch/v16.0/x.go)',
      );
      expect(checkHelpDocs(root, lists)).toEqual([
        'docs/a.md links to forge source pinned to a version (src/branch/v16.0), and a version branch drifts: drop the link',
      ]);
    });

    test('allows a link to a fixed tag', () => {
      const root = only(
        '[x](https://codeberg.org/forgejo/forgejo/src/tag/v16.0.1/x.go)',
      );
      expect(checkHelpDocs(root, lists)).toEqual([]);
    });

    test('does not check a doc that is not shipped', () => {
      const root = repo({ ...good, 'docs/dev.md': 'hush-hush' });
      expect(checkHelpDocs(root, lists)).toEqual([]);
    });
  });

  // Help's pages are short, so a long one is a page to split.
  describe('the word cap', () => {
    test('countWords leaves out link addresses and bare marks', () => {
      expect(
        countWords('See [the docs](https://example.com/a/b) now. - **'),
      ).toBe(4);
    });

    const words = (n: number) => `# A\n\n${'word '.repeat(n)}\n`;
    const only = (body: string) => repo({ ...good, 'docs/a.md': body });

    test('fails on a page over 500 words, and names it', () => {
      expect(checkHelpDocs(only(words(501)), lists)).toEqual([
        'docs/a.md has 502 words (limit 500): split it into shorter pages',
      ]);
    });

    test('allows exactly 500 words, the title counted', () => {
      expect(checkHelpDocs(only(words(499)), lists)).toEqual([]);
    });

    test('does not count a link address or markup', () => {
      const body = `# A\n\n${'[word](https://example.com/a/b/c) '.repeat(499)}\n`;
      expect(checkHelpDocs(only(body), lists)).toEqual([]);
    });

    test('skips a legacy page, until it is rewritten', () => {
      const root = only(words(900));
      expect(
        checkHelpDocs(root, {
          listed: [],
          legacy: ['a'],
          excluded: lists.excluded,
        }),
      ).toEqual([]);
    });

    test('still holds a legacy page to the other rules', () => {
      const root = only('# A\n\nSee hush-hush.');
      expect(
        checkHelpDocs(root, {
          listed: [],
          legacy: ['a'],
          excluded: lists.excluded,
        }),
      ).toHaveLength(1);
    });

    test('fails on a page on both the written and the legacy list', () => {
      expect(
        checkHelpDocs(repo(good), {
          listed: ['a'],
          legacy: ['a'],
          excluded: lists.excluded,
        }),
      ).toEqual(['docs/a.md is on both lists']);
    });
  });

  test('passes on this repository', () => {
    expect(checkHelpDocs(path.join(import.meta.dir, '..'))).toEqual([]);
  });
});

describe('pictures', () => {
  const bytes = (n: number) => Buffer.alloc(n, 1).toString('latin1');
  const withPicture = (over: Record<string, string> = {}) =>
    repo({
      ...good,
      'docs/a.md': '# A\n\n![Alt text](pictures/row.webp)\n',
      'docs/pictures/row.webp': bytes(1000),
      'docs/pictures/row-dark.webp': bytes(1000),
      ...over,
    });

  test('pass when the file and its dark twin are there and small', () => {
    expect(checkHelpDocs(withPicture(), lists)).toEqual([]);
  });

  test('a file under docs/pictures is not a doc that needs a list', () => {
    const root = withPicture();
    expect(checkHelpDocs(root, lists)).not.toContain(
      'docs/pictures/row.webp is on neither list',
    );
  });

  test('fail over the size budget, naming the file and its size', () => {
    const root = withPicture({
      'docs/pictures/row-dark.webp': bytes(MAX_PICTURE_BYTES + 1),
    });
    expect(checkHelpDocs(root, lists)).toEqual([
      `docs/pictures/row-dark.webp is ${MAX_PICTURE_BYTES + 1} bytes ` +
        `(limit ${MAX_PICTURE_BYTES}): crop it tighter or compress it`,
    ]);
  });

  test('fail on a picture with no file', () => {
    const root = repo({
      ...good,
      'docs/a.md': '# A\n\n![Alt text](pictures/gone.webp)\n',
    });
    expect(checkHelpDocs(root, lists)).toEqual([
      'docs/a.md shows pictures/gone.webp and its dark twin ' +
        'pictures/gone-dark.webp, but one is missing',
    ]);
  });

  test('fail on a missing dark twin', () => {
    const root = withPicture();
    rmSync(path.join(root, 'docs/pictures/row-dark.webp'));
    expect(checkHelpDocs(root, lists)).toEqual([
      'docs/a.md shows pictures/row.webp and its dark twin ' +
        'pictures/row-dark.webp, but one is missing',
    ]);
  });

  test('fail on a picture with no alt text', () => {
    const root = withPicture({
      'docs/a.md': '# A\n\n![](pictures/row.webp)\n',
    });
    expect(checkHelpDocs(root, lists)).toEqual([
      'docs/a.md has a picture with no alt text: pictures/row.webp',
    ]);
  });

  test('fail on a file in the folder that is not a WebP', () => {
    const root = withPicture({ 'docs/pictures/row.png': bytes(10) });
    expect(checkHelpDocs(root, lists)).toEqual([
      'docs/pictures/row.png is not a .webp: Help ships only WebP pictures',
    ]);
  });

  test('fail on a picture no doc shows', () => {
    const root = withPicture({
      'docs/pictures/lost.webp': bytes(10),
      'docs/pictures/lost-dark.webp': bytes(10),
    });
    expect(checkHelpDocs(root, lists)).toEqual([
      'docs/pictures/lost.webp is shown by no doc: delete it',
    ]);
  });
});
