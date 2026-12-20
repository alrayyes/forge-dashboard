/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { anchorsOf } from '../../../../scripts/check-doc-links.ts';
import { docsIndex, renderDoc, resolveDocLink } from './docs';
import { SHIPPED_DOCS } from './docs-list';

const sources = Object.fromEntries(
  SHIPPED_DOCS.map((d) => [
    d.slug,
    readFileSync(
      join(import.meta.dir, '..', '..', '..', '..', 'docs', `${d.slug}.md`),
      'utf8',
    ),
  ]),
);

// The page puts renderDoc's output in with {@html}, so what a doc can smuggle
// through the renderer is what the page can run.
describe('renderDoc with hostile input', () => {
  const hostile = [
    '# Title',
    '',
    '<script>alert(1)</script>',
    '',
    'Text <img src=x onerror=alert(1)> and <iframe src="https://example.com"></iframe>',
    '',
    '[click](javascript:alert(1)) and [data](data:text/html,<b>x</b>)',
    '',
    '<a href="javascript:alert(1)" onclick="alert(1)">raw</a>',
  ].join('\n');

  test('lets no script, handler, frame or script address through', async () => {
    const { html } = await renderDoc(hostile);
    expect(html).not.toMatch(/<script/i);
    expect(html).not.toMatch(/<iframe/i);
    expect(html).not.toMatch(/<[^>]*\son\w+\s*=/i);
    expect(html).not.toMatch(/href="(javascript|data):/i);
  });
});

// The shape search (#6855) builds on.
describe('the docs list', () => {
  test('gives each doc its slug, title, description, headings and text', async () => {
    const md =
      '# Accounts\n\nSign `in` with a [passkey](use-an-api-token.md).\n\n## API tokens\n\n```sh\ncurl example\n```\n\n### `a_b` & more\n\n## API tokens\n';
    const [doc] = await docsIndex({ 'use-an-api-token': md });
    expect(doc).toMatchObject({
      slug: 'use-an-api-token',
      title: expect.any(String),
      description: expect.any(String),
      headings: [
        { id: 'api-tokens', level: 2, text: 'API tokens' },
        { id: 'a_b--more', level: 3, text: 'a_b & more' },
        { id: 'api-tokens-1', level: 2, text: 'API tokens' },
      ],
      text: 'Accounts Sign in with a passkey. API tokens curl example a_b & more API tokens',
    });
  });

  test('splits a doc into sections: the lead, then one per heading', async () => {
    const md =
      '# Accounts\n\nLead words.\n\n## API tokens\n\nMake a **token**.\n\n```sh\ncurl example\n```\n\n### More\n\nLast.\n';
    const [doc] = await docsIndex({ 'use-an-api-token': md });
    expect(doc.sections).toEqual([
      { id: null, heading: null, text: 'Lead words.' },
      {
        id: 'api-tokens',
        heading: 'API tokens',
        text: 'Make a token. curl example',
      },
      { id: 'more', heading: 'More', text: 'Last.' },
    ]);
  });

  test('leaves out an empty lead', async () => {
    const [doc] = await docsIndex({
      'use-an-api-token': '# Accounts\n\n## One\n\nText.\n',
    });
    expect(doc.sections.map((s) => s.id)).toEqual(['one']);
  });

  test('covers every listed doc, in the listed order', async () => {
    const docs = await docsIndex(sources);
    expect(docs.map((d) => d.slug)).toEqual(SHIPPED_DOCS.map((d) => d.slug));
    for (const d of docs) {
      expect(d.title).not.toBe('');
      expect(d.description).not.toBe('');
      expect(d.text.length).toBeGreaterThan(100);
    }
  });

  // The docs' own anchors are written for GitHub, so Help must agree.
  test.each(SHIPPED_DOCS.map((d) => d.slug))(
    '%s has the heading ids GitHub gives it',
    async (slug) => {
      const [doc] = await docsIndex({ [slug]: sources[slug] });
      const anchors = anchorsOf(sources[slug]);
      for (const h of doc.headings) expect([...anchors]).toContain(h.id);
    },
  );
});

describe('a link in a doc', () => {
  test.each([
    ['#errors', '#errors'],
    ['use-an-api-token.md', '/help/use-an-api-token'],
    ['./use-an-api-token.md#errors', '/help/use-an-api-token#errors'],
    ['https://example.com/x', 'https://example.com/x'],
  ])('%s goes to %s', (href, to) => {
    expect(resolveDocLink(href)).toBe(to);
  });

  // Operator and developer pages are not shipped, so there is nothing to open.
  test.each(['configuration.md#x', '../ARCHITECTURE.md', 'api.md', '//x/y'])(
    '%s is plain text',
    (href) => {
      expect(resolveDocLink(href)).toBeNull();
    },
  );
});

describe('renderDoc links that leave the app', () => {
  const link = async (md: string): Promise<string> =>
    (await renderDoc(`# Title\n\n${md}\n`)).html;

  test('a web link opens in a new tab, and says so in sight and in words', async () => {
    const html = await link('[the forge](https://example.com/docs)');
    expect(html).toContain('target="_blank"');
    expect(html).toContain('rel="noopener noreferrer"');
    expect(html).toContain(
      '<span class="sr-only"> (opens in a new tab)</span>',
    );
    expect(html).toMatch(
      /<svg[^>]*class="external-icon"[^>]*aria-hidden="true"/,
    );
    // The cue sits inside the link, so it is part of the link's name.
    expect(html).toMatch(/<a [^>]*>the forge.*<\/a>/s);
    expect(html.match(/<\/a>/g)).toHaveLength(1);
    expect(html.indexOf('opens in a new tab')).toBeLessThan(
      html.indexOf('</a>'),
    );
  });

  test('a link to another doc or to an anchor gets no cue', async () => {
    const html = await link('[a doc](running.md) and [here](#title)');
    expect(html).not.toContain('opens in a new tab');
    expect(html).not.toContain('external-icon');
    expect(html).not.toContain('target=');
  });

  test('a mail link gets no cue, since it opens no site', async () => {
    const html = await link('[write](mailto:a@example.com)');
    // The shared link_open still gives it target="_blank". That predates this
    // change and is out of its scope.
    expect(html).toContain('target="_blank"');
    expect(html).not.toContain('external-icon');
    expect(html).not.toContain('opens in a new tab');
  });

  test('forge text rendered elsewhere is unchanged', async () => {
    const { renderMarkdown } = await import('../markdown.ts');
    const html = await renderMarkdown('[x](https://example.com)');
    expect(html).not.toContain('external-icon');
    expect(html).not.toContain('opens in a new tab');
  });

  test('draws the same mark as ExternalLinkIcon.svelte', async () => {
    const icon = readFileSync(
      join(import.meta.dir, '..', 'ExternalLinkIcon.svelte'),
      'utf8',
    );
    const path = /<path\s+d="([^"]+)"/.exec(icon)?.[1];
    expect(
      (await link('[x](https://example.com)')).includes(`d="${path}"`),
    ).toBe(true);
  });
});

describe('renderDoc pictures', () => {
  const pic = async (md: string): Promise<string> =>
    (await renderDoc(`# Title\n\n${md}\n`)).html;

  test('a picture of the docs folder is two images, one per theme', async () => {
    const html = await pic('![The Behind chip](pictures/behind-main.webp)');
    expect(html).toContain('src="/help/pictures/behind-main.webp"');
    expect(html).toContain('src="/help/pictures/behind-main-dark.webp"');
    expect(html.match(/alt="The Behind chip"/g)).toHaveLength(2);
    expect(html).toContain('help-pic-light');
    expect(html).toContain('help-pic-dark');
    expect(html).toContain('loading="lazy"');
  });

  test('stays on this server: no referrer, and no link to the file', async () => {
    const html = await pic('![x](pictures/behind-main.webp)');
    expect(html).not.toContain('<a ');
    expect(html).not.toMatch(/src="https?:/);
  });

  test.each([
    'https://example.com/x.webp',
    '/etc/passwd.webp',
    'pictures/../x.webp',
    'pictures/x.png',
    'pictures/a/b.webp',
  ])('%s is not loaded', async (src) => {
    const html = await pic(`![alt text](${src})`);
    expect(html).not.toContain('<img');
    expect(html).toContain('alt text');
  });
});
