/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import { renderMarkdown } from '#lib/ui/markdown.js';
import { demoteHeadings } from './changelog-notes';

// The changelog page renders each release's notes this way: the shared safe
// renderer with mono references on, then headings demoted below the release
// title (+page.svelte). These notes were once checked in a browser by
// tests/changelog.spec.ts (#5931); the markup is what the browser was shown.
const render = async (notes: string) =>
  demoteHeadings(await renderMarkdown(notes, { monoReferences: true }));

const hrefs = (html: string) =>
  [...html.matchAll(/<a\s[^>]*?href="([^"]*)"/g)].map((m) => m[1]);
const text = (html: string) =>
  html
    .replace(/<[^>]*>/g, '')
    .replace(/\s+/g, ' ')
    .trim();

// The notes come from commit messages, so a link in them is untrusted text
// turned into an anchor. Only http(s) links may become one, and nothing in a
// URL may break out of the href attribute (#891).
describe('release notes as the changelog page renders them', () => {
  test('a link in the notes cannot run script or add an attribute', async () => {
    const html = await render(
      [
        '### Features',
        '* a [scheme](javascript:alert(1)) link',
        '* a [quote](https://example.com/a"onmouseover="alert(2)) link',
        '* a [fine](https://example.com/ok) link',
      ].join('\n'),
    );

    expect(
      hrefs(html).filter((h) => h === 'https://example.com/ok'),
    ).toHaveLength(1);
    for (const href of hrefs(html)) expect(href).toMatch(/^https?:\/\//);
    expect(html).not.toMatch(/<[^>]*\sonmouseover/i);
    expect(html).not.toContain('href="javascript');
  });

  test('render as Markdown, safely', async () => {
    const html = await render(
      [
        '### Features',
        '* **web:** fix the `thing` ([#12](https://example.com/12)) ([6bf88c3](https://example.com/c))',
        '* a [scheme](javascript:alert(1)) link and <script>window.__ran = 1</script>',
      ].join('\n'),
    );

    expect(
      [...html.matchAll(/<strong>(.*?)<\/strong>/g)].map((m) => m[1]),
    ).toEqual(['web:']);
    expect([...html.matchAll(/<code>(.*?)<\/code>/g)].map((m) => m[1])).toEqual(
      ['thing'],
    );
    expect(text(html)).not.toContain('**');
    expect(html.match(/<li>/g)).toHaveLength(2);
    const mono = [
      ...html.matchAll(/<a\s[^>]*class="mono"[^>]*>(.*?)<\/a>/g),
    ].map((m) => text(m[1]));
    expect(mono).toEqual(['#12 (opens on the forge in a new tab)', '6bf88c3']);
    expect(html).not.toContain('href="javascript');
    expect(html).not.toContain('<script');
    // Shown as the characters the note holds, as escaped text.
    expect(html).toContain('&lt;script&gt;window.__ran = 1&lt;/script&gt;');
    const anchors = html.match(/<a\s[^>]*>/g) ?? [];
    expect(anchors).toHaveLength(2);
    for (const a of anchors) expect(a).toContain('rel="noopener noreferrer"');
  });

  test('headings in the notes stay below the release title', async () => {
    const html = await render(
      '## Upgrading\n\n### Features\n* a\n\n* **BREAKING:** x\n\n## Nested\n\n* kept',
    );

    expect(html).not.toMatch(/<h[12][\s>]/);
    expect(html.match(/<h3>Upgrading<\/h3>/g)).toHaveLength(1);
    expect(html).toContain('<h3>Nested</h3>');
    expect(text(html)).toContain('kept');
  });
});
