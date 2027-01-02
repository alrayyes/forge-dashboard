import { afterEach, beforeEach, expect, test } from 'vitest';
import { cdp, page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import { detailsCache } from '../data/details-cache';
import {
  registerForgeCapabilities,
  resetForgeCapabilities,
} from '../data/forges';
import BODY from '../fixtures/dependabot-body.txt?raw';
import { dialogAxe } from './dialog-axe';
import PullRequestDetailsDialog, {
  type ItemTarget,
} from './PullRequestDetailsDialog.svelte';

// A Dependabot description is HTML inside Markdown (#4241). Opened in the
// dialog it shows as collapsible release notes, lists, a quote and code, not
// as angle brackets, and nothing the author wrote can run, load or restyle.
// The dialog draws itself with the app's styles and a stubbed details read.
// Moved from tests/pr-details-dependabot-description.spec.ts (#5931).

const HOSTILE = `${BODY}\n<script>window.__pwned = 1</script>\n<img src="https://evil.example/p.gif">\n<p onclick="window.__pwned = 2" style="position:fixed;inset:0">x</p>\n<a href="javascript:window.__pwned = 3">js</a>\n<details>\n<details>\n<details>`;

const TARGET: ItemTarget = {
  forge: 'github',
  repo: 'alrayyes/forge-dashboard',
  title: 'chore(deps): bump peter-evans/create-pull-request',
  url: 'https://example.com/42',
  subject: 'pull-request',
  number: 42,
  kind: 'dependency',
};

const none = { count: 0, logins: [] };
const realFetch = window.fetch;

// Nothing is kept (404), the realistic first open, then the live read.
function serve(text: string) {
  const details = {
    description: {
      text,
      format: 'markdown',
      truncated: false,
      edited: false,
      reactions: { thumbsUp: none, thumbsDown: none },
    },
    comments: [],
    commentCount: 0,
    commentsTruncated: false,
    releaseNotes: null,
  };
  window.fetch = (async (input: RequestInfo | URL) =>
    String(input).includes('cached=true')
      ? new Response(JSON.stringify({ error: 'nothing kept' }), { status: 404 })
      : new Response(JSON.stringify(details), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })) as typeof fetch;
}

const dialogEl = () => document.querySelector('dialog') as HTMLDialogElement;
const axeFor = dialogAxe(dialogEl);
const markdown = () =>
  dialogEl().querySelector('.details-body .markdown') as HTMLElement;
const all = (selector: string) => markdown().querySelectorAll(selector);
const first = (selector: string) =>
  markdown().querySelector(selector) as HTMLElement;

// The <details> the description wrote whose summary says `title`.
const section = (title: string) =>
  [...all('details')].find((d) =>
    d.querySelector(':scope > summary')?.textContent?.includes(title),
  ) as HTMLDetailsElement;
const summaryOf = (title: string) =>
  section(title).querySelector(':scope > summary') as HTMLElement;

async function open(text: string) {
  serve(text);
  registerForgeCapabilities([
    { forge: 'github', capabilities: { label: 'GitHub' } },
  ]);
  const screen = await render(PullRequestDetailsDialog);
  screen.component.open(TARGET, 'none');
  await expect.element(page.getByRole('dialog')).toBeVisible();
  await userEvent.click(page.getByText('Generated description'));
}

beforeEach(() => detailsCache.clear());

afterEach(async () => {
  window.fetch = realFetch;
  axeFor.reset();
  resetForgeCapabilities();
  dialogEl()?.close();
  Reflect.deleteProperty(window, '__pwned');
  await cdp().send('Emulation.setEmulatedMedia', { features: [] });
});

for (const scheme of ['light', 'dark'] as const) {
  for (const width of [390, 1280]) {
    test(`a Dependabot description renders as structure at ${width}px in ${scheme}`, async () => {
      await cdp().send('Emulation.setEmulatedMedia', {
        features: [{ name: 'prefers-color-scheme', value: scheme }],
      });
      await page.viewport(width, 800);
      await open(BODY);

      await expect.poll(() => all('details').length).toBe(3);
      await expect
        .element(page.elementLocator(markdown()).getByText('Release notes'))
        .toBeVisible();
      expect(markdown().textContent).not.toContain('<details>');
      expect(markdown().textContent).not.toContain('<summary>');
      expect(all('blockquote ul li').length).not.toBe(0);
      // Collapsed until opened.
      await expect.element(first('blockquote code')).not.toBeVisible();
      await userEvent.click(summaryOf('Release notes'));
      await expect.element(first('blockquote code')).toBeVisible();

      await userEvent.click(summaryOf('Commits'));
      await expect.element(first('details[open] li')).toBeVisible();

      // The commands section is the last details. It holds Markdown, not
      // just tags, so its list items and code spans must be inside it.
      const title = 'Dependabot commands and options';
      const commands = () => section(title);
      await expect
        .element(commands().querySelector('code') as HTMLElement)
        .not.toBeVisible();
      await userEvent.click(summaryOf(title));
      await expect.poll(() => commands().open).toBe(true);
      expect(commands().querySelectorAll('li')).toHaveLength(2);
      for (const command of ['@dependabot rebase', '@dependabot merge']) {
        const code = [...commands().querySelectorAll('li code')].find((c) =>
          c.textContent?.includes(command),
        );
        await expect.element(code as HTMLElement).toBeVisible();
      }
      expect(commands().textContent).toContain(
        'You can trigger Dependabot actions by commenting on this PR',
      );

      // Links keep the link rules.
      expect(all('a').length).not.toBe(0);
      for (const a of all('a')) {
        expect(a.getAttribute('rel')).toBe('noopener noreferrer');
        expect(a.getAttribute('href')).toMatch(/^https?:\/\//);
      }
      // Nothing makes the page scroll sideways.
      const body = dialogEl().querySelector('.details-body') as HTMLElement;
      expect(body.scrollWidth).toBeLessThanOrEqual(body.clientWidth);

      expect(await axeFor.clean(), 'axe').toEqual([]);
      expect(await axeFor.contrastClean(), 'contrast').toEqual([]);
    });
  }
}

test('a hostile description runs nothing and stays inside the dialog', async () => {
  await page.viewport(390, 800);
  // Every request the page makes, images included.
  const requests: string[] = [];
  const record = (event: unknown) =>
    requests.push((event as { request: { url: string } }).request.url);
  await cdp().send('Network.enable');
  cdp().on('Network.requestWillBeSent', record);
  try {
    await open(HOSTILE);
    await expect.element(first('details')).toBeVisible();
    // Its address is only ever a query to the image proxy, which decides
    // whether to fetch it (#3405).
    await expect
      .poll(() =>
        requests.some(
          (u) =>
            new URL(u).pathname === '/api/v1/images' &&
            new URL(u).searchParams.get('url') === 'https://evil.example/p.gif',
        ),
      )
      .toBe(true);
    expect(
      requests.filter((u) => new URL(u).hostname === 'evil.example'),
    ).toEqual([]);
  } finally {
    cdp().off('Network.requestWillBeSent', record);
    await cdp().send('Network.disable');
  }
  expect((window as unknown as { __pwned?: number }).__pwned).toBeUndefined();
  expect(all('script, iframe, svg, form, style')).toHaveLength(0);
  expect(all('[onclick], [style]')).toHaveLength(0);
  expect(all('a[href^="javascript:"]')).toHaveLength(0);
  // Everything it opened is closed inside the description.
  expect(markdown().getBoundingClientRect().right).toBeLessThanOrEqual(
    window.innerWidth + 1,
  );
  await expect
    .element(page.getByRole('button', { name: 'Close details' }))
    .toBeVisible();
});
