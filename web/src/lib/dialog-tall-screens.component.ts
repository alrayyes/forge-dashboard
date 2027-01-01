import { afterEach, expect, test } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import { AdvisoriesDialog } from '#lib/features/main-branches/index.js';
import PullRequestDetailsDialog from './PullRequestDetailsDialog.svelte';

// The dialogs use a tall screen's height and keep prose lines readable
// (#5220).

const SENTENCE =
  'The dashboard reads each forge once and keeps what it heard from webhooks. ';

const none = { count: 0, logins: [] };
const answer = (text: string, html: string) => ({
  description: {
    text,
    html,
    truncated: false,
    edited: false,
    reactions: { thumbsUp: none, thumbsDown: none },
  },
  comments: [],
  commentCount: 0,
  commentsTruncated: false,
});

const realFetch = window.fetch;

function serve(payload: unknown) {
  window.fetch = (async () =>
    new Response(JSON.stringify(payload), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    })) as unknown as typeof fetch;
}

const dialogEl = () => document.querySelector('dialog') as HTMLDialogElement;

async function openDetails(width: number, height: number, markdown: string) {
  serve(answer(markdown, ''));
  await page.viewport(width, height);
  document.body.style.minHeight = '0';
  const screen = await render(PullRequestDetailsDialog);
  screen.component.open(
    {
      forge: 'alpha',
      repo: 'acme/widgets',
      title: 'chore(deps): bump a thing',
      url: 'https://example.com/acme/widgets/pull/199',
      subject: 'pull-request',
      number: 199,
      kind: 'regular',
    },
    'none',
  );
  await expect.element(page.getByRole('dialog')).toBeVisible();
  await expect
    .poll(() => document.querySelector('.details-skeleton'))
    .toBeNull();
  await document.fonts.ready;
}

// How many characters sit on each rendered line of an element's text.
function lineLengths(element: Element): number[] {
  const lines = new Map<number, number>();
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = node.textContent ?? '';
    for (let i = 0; i < text.length; i++) {
      range.setStart(node, i);
      range.setEnd(node, i + 1);
      const box = range.getClientRects()[0];
      if (!box) continue;
      const top = Math.round(box.top);
      lines.set(top, (lines.get(top) ?? 0) + 1);
    }
  }
  return [...lines.values()];
}

afterEach(() => {
  window.fetch = realFetch;
  document.querySelector('dialog')?.close();
  document.body.style.minHeight = '';
});

test('a long description fills 92% of a tall screen, with equal space above and below', async () => {
  await openDetails(2560, 1440, SENTENCE.repeat(400));
  const box = dialogEl().getBoundingClientRect();
  expect(Math.abs(box.height - 0.92 * 1440)).toBeLessThanOrEqual(2);
  expect(Math.abs(box.top - (1440 - box.bottom))).toBeLessThanOrEqual(2);
});

test('a short description leaves a short dialog on a tall screen', async () => {
  await openDetails(2560, 1440, 'Small change.');
  expect(dialogEl().getBoundingClientRect().height).toBeLessThan(900);
});

test('prose has at most 80 characters a line while code spans the body', async () => {
  await openDetails(
    1280,
    900,
    [
      SENTENCE.repeat(6),
      `- ${SENTENCE.repeat(3)}`,
      `> ${SENTENCE.repeat(3)}`,
      '```\nshort\n```',
      `1. ${SENTENCE.repeat(3)}\n2. Then run:\n   \`\`\`\n   make\n   \`\`\``,
    ].join('\n\n'),
  );
  const markdown = dialogEl().querySelector('.markdown') as HTMLElement;
  for (const tag of ['p', 'li', 'blockquote']) {
    const lengths = lineLengths(markdown.querySelector(tag) as Element);
    expect(lengths.length, `${tag} wraps`).toBeGreaterThan(1);
    expect(Math.max(...lengths), `${tag} line`).toBeLessThanOrEqual(80);
  }
  // A code block in one item leaves the others capped.
  const step = markdown.querySelector('ol > li') as Element;
  expect(Math.max(...lineLengths(step))).toBeLessThanOrEqual(80);
  const code = markdown.querySelector('pre') as HTMLElement;
  expect(code.getBoundingClientRect().width).toBeCloseTo(
    markdown.getBoundingClientRect().width,
    0,
  );
});

test('the advisories dialog is not held at 900px on a tall screen', async () => {
  serve({
    state: 'known',
    url: 'https://example.com/acme/widgets/security',
    advisories: [],
  });
  await page.viewport(1280, 1200);
  document.body.style.minHeight = '0';
  const screen = await render(AdvisoriesDialog);
  screen.component.open({
    forge: 'alpha',
    fullName: 'acme/widgets',
    branch: 'main',
    advisories: {
      state: 'known',
      count: 0,
      highest: 'low',
      url: 'https://example.com/acme/widgets/security',
    } as never,
  });
  await expect.element(page.getByTestId('advisories-dialog')).toBeVisible();
  expect(dialogEl().getBoundingClientRect().height).toBeCloseTo(0.86 * 1200, 0);
});
