import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { cdp, page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import './../../../../.storybook/app-styles.ts';
import { detailsCache } from '../../data/details-cache';
import { dialogAxe } from '../../dialogs/dialog-axe';
import { PullRequestDetailsDialog } from '../../dialogs/index.js';

// A fenced block in the details pop-up is coloured by its language and stays
// readable in light, dark and forced colours (#6841). It needs a browser: the
// colours come from the real stylesheet's cascade, and forced colours is the
// browser's own emulation. The renderer, the palette ratios and the copy of the
// text are covered elsewhere.

const GO = `package main\n\nfunc main() {\n\tprintln("a < b && c ${'and a long tail that scrolls inside its block '.repeat(4)}")\n}`;
const DESCRIPTION = [
  'Before and after:',
  '',
  '```go',
  GO,
  '```',
  '',
  '```diff',
  '-old',
  '+new',
  '```',
  '',
  '```',
  'no language',
  '```',
].join('\n');

const none = { count: 0, logins: [] };
const BODY = {
  description: {
    text: DESCRIPTION,
    format: 'markdown',
    truncated: false,
    edited: false,
    reactions: { thumbsUp: none, thumbsDown: none },
  },
  comments: [],
  commentCount: 0,
  commentsTruncated: false,
  reviewCommentCount: 0,
  reviewCommentsTruncated: false,
  releaseNotes: null,
};

const axeCheck = dialogAxe(
  () => document.querySelector('dialog') as HTMLDialogElement,
);

beforeEach(() => {
  detailsCache.clear();
  vi.spyOn(window, 'fetch').mockImplementation(
    async () =>
      new Response(JSON.stringify(BODY), {
        headers: { 'Content-Type': 'application/json' },
      }),
  );
});

afterEach(async () => {
  vi.restoreAllMocks();
  axeCheck.reset();
  document.querySelector('dialog')?.close();
  await cdp().send('Emulation.setEmulatedMedia', { features: [] });
});

const SIZES = [
  { width: 1280, height: 800 },
  { width: 390, height: 844 },
];

const MODES = [
  { name: 'light', feature: ['prefers-color-scheme', 'light'] },
  { name: 'dark', feature: ['prefers-color-scheme', 'dark'] },
  { name: 'forced colours', feature: ['forced-colors', 'active'] },
];

const find = (selector: string) =>
  document.querySelector(`dialog ${selector}`) as HTMLElement;

for (const mode of MODES) {
  for (const size of SIZES) {
    test(`go and diff blocks are coloured, contained and axe is clean (${mode.name}, ${size.width}px)`, async () => {
      const [name, value] = mode.feature;
      await cdp().send('Emulation.setEmulatedMedia', {
        features: [{ name, value }],
      });
      await page.viewport(size.width, size.height);
      const screen = await render(PullRequestDetailsDialog);
      screen.component.open(
        {
          forge: 'alpha',
          repo: 'acme/widgets',
          title: 'Add structured logging',
          url: 'https://example.com/acme/widgets/pull/42',
          subject: 'pull-request',
          number: 42,
          kind: 'regular',
        },
        'none',
      );

      // The grammar is a lazy chunk, slow on a loaded runner (#7213).
      await expect
        .poll(() => find('code.language-go .tok-keyword'), { timeout: 10_000 })
        .not.toBeNull();
      const code = find('pre > code.language-go');
      const keyword = find('code.language-go .tok-keyword');
      // The palette's colour differs from the block's plain colour, except in
      // forced colours, where the block is plain.
      const kept = getComputedStyle(keyword).color;
      const plain = getComputedStyle(code).color;
      if (mode.name === 'forced colours') expect(kept).toBe(plain);
      else expect(kept).not.toBe(plain);
      expect(code.textContent).toBe(`${GO}\n`);

      await expect
        .poll(() => find('pre > code.language-diff [class^="tok-"]'), {
          timeout: 10_000,
        })
        .not.toBeNull();
      expect(find('pre > code.language-diff').textContent).toBe('-old\n+new\n');

      // The plain block stays plain.
      expect(find('pre > code:not([class])')).not.toBeNull();
      expect(find('pre > code:not([class]) span')).toBeNull();

      // A long line scrolls inside its block; the pop-up and the page don't.
      const pre = code.parentElement as HTMLElement;
      expect(pre.scrollWidth).toBeGreaterThan(pre.clientWidth);
      const dialog = document.querySelector('dialog') as HTMLDialogElement;
      await expect.poll(() => dialog.scrollWidth - dialog.clientWidth).toBe(0);
      // Nor does anything between the block and the pop-up: the dialog's
      // scrolling body would otherwise take the long line without a trace.
      for (let el = pre.parentElement; el && el !== dialog; ) {
        if (el.clientWidth) expect(el.scrollWidth - el.clientWidth).toBe(0);
        el = el.parentElement;
      }
      expect(
        document.documentElement.scrollWidth -
          document.documentElement.clientWidth,
      ).toBeLessThanOrEqual(0);

      expect(await axeCheck.clean(dialog, null)).toEqual([]);
      expect(await axeCheck.contrastClean()).toEqual([]);
    });
  }
}
