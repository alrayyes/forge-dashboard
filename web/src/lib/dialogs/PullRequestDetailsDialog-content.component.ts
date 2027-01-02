import { afterEach, beforeEach, expect, test } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import { detailsCache } from '../data/details-cache';
import {
  registerForgeCapabilities,
  resetForgeCapabilities,
} from '../data/forges';
import { dialogAxe } from './dialog-axe';
import PullRequestDetailsDialog, {
  type ItemTarget,
} from './PullRequestDetailsDialog.svelte';

// What the pull request dialog does with the text and the errors the server
// hands it: a failed read says why, a long thread says it is cut, and the
// markdown, avatars and comment markers are never trusted. The dialog draws
// itself with the app's styles and a stubbed details read. Moved from
// tests/pr-details-dialog.spec.ts (#5931).

const TARGET: ItemTarget = {
  forge: 'github',
  repo: 'alrayyes/forge-dashboard',
  title: 'Add structured logging',
  url: 'https://example.com/42',
  subject: 'pull-request',
  number: 42,
  kind: 'regular',
};

const none = { count: 0, logins: [] };
const reactions = { thumbsUp: none, thumbsDown: none };
const text = (value: string) => ({
  text: value,
  format: 'markdown',
  truncated: false,
  edited: false,
  reactions,
});
const comment = (id: string, extra: Record<string, unknown> = {}) => ({
  id,
  author: { login: 'alice', avatarUrl: `https://example.invalid/${id}.png` },
  createdAt: new Date(Date.now() - 120 * 60_000).toISOString(),
  updatedAt: null,
  edited: false,
  text: `Comment ${id}`,
  format: 'markdown',
  truncated: false,
  reactions,
  ...extra,
});
const details = (extra: Record<string, unknown> = {}) => ({
  description: text('This adds **structured** logging.'),
  comments: [],
  commentCount: 0,
  commentsTruncated: false,
  releaseNotes: null,
  ...extra,
});

const realFetch = window.fetch;

// Nothing is kept (404), the realistic first open; the live read answers with
// `live`, which a test can change before pressing Try again.
function serve(live: () => Response) {
  window.fetch = (async (input: RequestInfo | URL) =>
    String(input).includes('cached=true')
      ? new Response(JSON.stringify({ error: 'nothing kept' }), { status: 404 })
      : live()) as typeof fetch;
}

const ok = (body: object) =>
  new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });

async function open() {
  registerForgeCapabilities([
    { forge: 'github', capabilities: { label: 'GitHub' } },
  ]);
  const screen = await render(PullRequestDetailsDialog);
  screen.component.open(TARGET, 'none');
  await expect.element(page.getByRole('dialog')).toBeVisible();
}

const dialogEl = () => document.querySelector('dialog') as HTMLDialogElement;
const axeFor = dialogAxe(dialogEl);
// Waits for an element's text to match. Read from the element each time, so a
// redraw that replaces it is followed.
const said = (get: () => Element, pattern: RegExp) =>
  expect
    .poll(() => pattern.test((get().textContent ?? '').replace(/\s+/g, ' ')))
    .toBe(true);
const body = () => dialogEl().querySelector('.details-body') as HTMLElement;
const markdown = () =>
  dialogEl().querySelector('.details-body .markdown') as HTMLElement;

beforeEach(() => detailsCache.clear());

afterEach(() => {
  window.fetch = realFetch;
  axeFor.reset();
  resetForgeCapabilities();
  dialogEl()?.close();
  Reflect.deleteProperty(window, '__pwned');
});

test('a server error shows its reason, and one with no body says the status', async () => {
  let answer = JSON.stringify({ error: 'the forge said no' });
  serve(() => new Response(answer, { status: 500 }));
  await open();
  await said(
    () => page.getByRole('alert').element(),
    /Could not load the details: the forge said no/,
  );

  answer = 'oops';
  await userEvent.click(page.getByRole('button', { name: 'Try again' }));
  await said(
    () => page.getByRole('alert').element(),
    /the server answered 500/,
  );
});

test('past 50 comments it says so and links to the forge', async () => {
  serve(() =>
    ok(
      details({
        comments: Array.from({ length: 50 }, (_, i) => comment(`c${i}`)),
        commentCount: 73,
        commentsTruncated: true,
      }),
    ),
  );
  await open();
  await said(dialogEl, /Showing the first 50 of 73 comments\./);
  const rest = page.getByRole('link', { name: /Read the rest on GitHub/ });
  await expect.element(rest).toHaveAttribute('href', 'https://example.com/42');
  // It means to leave, so the in-app link rule passes it by (#7205).
  await expect.element(rest).toHaveAttribute('data-forge-link');
  await expect
    .element(dialogEl().querySelector('a.open-on-forge') as HTMLElement)
    .toHaveAttribute('data-forge-link', '');
});

test('raw HTML and javascript: links in a description or comment never become live markup', async () => {
  const hostile =
    '<script>window.__pwned = 1</script>\n\n<img src=x onerror="window.__pwned = 2">\n\n[click](javascript:window.__pwned=3) [ok](https://example.org/x)';
  serve(() =>
    ok(
      details({
        description: text(hostile),
        comments: [comment('c1', { text: hostile })],
        commentCount: 1,
      }),
    ),
  );
  await open();
  const link = page
    .getByRole('dialog')
    .getByRole('link', { name: 'ok' })
    .first();
  await expect.element(link).toBeVisible();
  expect(body().querySelectorAll('script')).toHaveLength(0);
  expect(body().querySelectorAll('img:not(.avatar)')).toHaveLength(0);
  expect(body().querySelectorAll('a[href^="javascript:" i]')).toHaveLength(0);
  expect((window as unknown as { __pwned?: number }).__pwned).toBeUndefined();
  await expect.element(link).toHaveAttribute('target', '_blank');
  await expect.element(link).toHaveAttribute('rel', 'noopener noreferrer');
});

test('HTML comments in a description are hidden, code keeps its text, with no axe violations', async () => {
  const source = [
    '- [ ] <!-- rebase-check -->If you want to rebase/retry this PR, check this box',
    '',
    '<!--',
    'a multi-line',
    'marker',
    '-->',
    '',
    'Inline `<!-- kept in code -->` stays.',
    '',
    '```html',
    '<!-- kept in fence -->',
    '```',
    '',
    `<!--renovate-debug:${'eyJjcmVhdGVkSW5WZXIiOiIxIn0='.repeat(6)}-->`,
  ].join('\n');
  serve(() => ok(details({ description: text(source) })));
  await open();
  await expect
    .element(
      page.getByRole('checkbox', {
        name: 'If you want to rebase/retry this PR, check this box',
      }),
    )
    .toBeVisible();
  const content = markdown();
  for (const hidden of [
    'rebase-check',
    'renovate-debug',
    'multi-line',
    '<!--renovate',
  ]) {
    expect(content.textContent).not.toContain(hidden);
  }
  expect(content.querySelector('code')?.textContent).toBe(
    '<!-- kept in code -->',
  );
  expect(content.querySelector('pre')?.textContent).toContain(
    '<!-- kept in fence -->',
  );
  expect(
    await axeFor.clean(document.body, [
      'wcag2a',
      'wcag2aa',
      'wcag21a',
      'wcag21aa',
    ]),
    'axe',
  ).toEqual([]);
  expect(await axeFor.contrastClean(), 'contrast').toEqual([]);
});

test('markdown links must be absolute http(s) or mailto; relative and protocol-relative ones are plain text', async () => {
  serve(() =>
    ok(
      details({
        description: text(
          '[rel](/api/v1/dashboard) [proto](//evil.example/x) [frag](#top) [ok](https://example.org/x) [mail](mailto:a@example.org)',
        ),
      }),
    ),
  );
  await open();
  await expect
    .element(page.getByRole('dialog').getByRole('link', { name: 'ok' }))
    .toBeVisible();
  const content = markdown();
  expect(content.querySelectorAll('a')).toHaveLength(2);
  for (const word of ['rel', 'proto', 'frag']) {
    expect(content.textContent).toContain(word);
  }
  expect(content.querySelectorAll('a[href^="/"], a[href^="#"]')).toHaveLength(
    0,
  );
});

test('an avatar is shown only from an https URL; other schemes fall back to the initial', async () => {
  performance.clearResourceTimings();
  const https = 'https://example.invalid/https-only.png';
  const avatar = (id: string, url: string) =>
    comment(id, { author: { login: `user${id}`, avatarUrl: url } });
  serve(() =>
    ok(
      details({
        comments: [
          avatar('1', 'javascript:window.__pwned=1'),
          avatar(
            '2',
            'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg"/>',
          ),
          avatar('3', 'http://example.invalid/http.png'),
          avatar('4', https),
        ],
        commentCount: 4,
      }),
    ),
  );
  await open();
  await expect
    .poll(() => dialogEl().querySelectorAll('.details-comment').length)
    .toBe(4);
  // Settled: an image asked for later would still be caught here.
  await new Promise((r) => setTimeout(r, 500));
  const asked = performance
    .getEntriesByType('resource')
    .map((e) => new URL(e.name).searchParams.get('url') ?? '')
    .filter((u) => /\/(https-only|http)\.png$|^(javascript|data):/.test(u));
  expect(new Set(asked)).toEqual(new Set([https]));
  const sources = [...dialogEl().querySelectorAll('.details-comment img')].map(
    (img) => new URL((img as HTMLImageElement).src).searchParams.get('url'),
  );
  expect(sources.filter((s) => s !== https)).toEqual([]);
  expect(dialogEl().querySelectorAll('.avatar')).toHaveLength(4);
});
