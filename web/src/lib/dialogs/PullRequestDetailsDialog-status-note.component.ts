import { afterEach, expect, test } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import { mergeHelpLink } from '../help/merge-help-link.js';
import { createHeaderParts } from '../ui/drawn-parts.js';
import { dialogAxe } from './dialog-axe';
import PullRequestDetailsDialog, {
  type ItemTarget,
} from './PullRequestDetailsDialog.svelte';

// The pop-up's status note with its Help link (#8732). The link is as long as
// the reason it names, and it used to leave the words a column one letter wide.

const parts = createHeaderParts();
const realFetch = window.fetch;

async function openWith(width: number, reason: string) {
  window.fetch = (async () =>
    new Response('{}', { status: 500 })) as unknown as typeof fetch;
  await page.viewport(width, width < 760 ? 800 : 900);
  document.body.style.minHeight = '0';
  const screen = await render(PullRequestDetailsDialog);
  const state = document.createElement('span');
  state.textContent = 'Cancelled';
  screen.component.open(
    {
      forge: 'alpha',
      repo: 'acme/widgets',
      title: 'Cancelled run',
      url: 'https://example.com/acme/widgets/pull/1',
      subject: 'pull-request',
      number: 1,
      kind: 'regular',
      status: { state, attributes: document.createElement('div') },
    } satisfies ItemTarget,
    'none',
  );
  const help = mergeHelpLink(reason);
  const area = document.createElement('div');
  area.className = 'status-area';
  parts.drawStatusBlock(area, {
    id: 'status-area-1',
    message: 'Blocked, the only run was cancelled',
    next: 'Run the checks again, then merge.',
    fix: false,
    help,
  });
  screen.component.setChrome({
    status: area,
    feedback: null,
    option: null,
    autoUpdate: null,
    actions: [],
  });
  await expect
    .element(page.getByRole('link', { name: help?.label }))
    .toBeVisible();
  await document.fonts.ready;
  const part = (selector: string) =>
    area.querySelector(selector) as HTMLElement;
  return {
    area,
    text: part('.status-area-text'),
    link: part('.status-area-help'),
  };
}

afterEach(() => {
  window.fetch = realFetch;
  parts.destroy();
  document.querySelector('dialog')?.close();
  document.body.style.minHeight = '';
});

// The width of 12 characters in the element's own font.
function twelveCharacters(element: HTMLElement) {
  const probe = document.createElement('span');
  probe.style.cssText = 'position:absolute;visibility:hidden;width:12ch';
  element.append(probe);
  const width = probe.getBoundingClientRect().width;
  probe.remove();
  return width;
}

const reasons = ['blocked_by_forge', 'ci_failing', 'run_cancelled', 'draft'];

for (const width of [320, 390, 768, 1280]) {
  test.each(reasons)(
    `the %s note keeps its words readable at ${width}px`,
    async (reason) => {
      const { area, text, link } = await openWith(width, reason);
      const box = area.getBoundingClientRect();
      const words = text.getBoundingClientRect();
      const help = link.getBoundingClientRect();

      expect(words.width).toBeGreaterThanOrEqual(twelveCharacters(text));
      // Beside the words, or on a line of its own under them.
      expect(
        help.left >= words.right || help.top >= words.bottom - 1,
        'the link covers the words',
      ).toBe(true);
      expect(words.right).toBeLessThanOrEqual(box.right);
      expect(help.right).toBeLessThanOrEqual(box.right);
      expect(area.scrollWidth).toBeLessThanOrEqual(area.clientWidth);
      expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
    },
  );
}

test('a link with no room beside the words wraps under them', async () => {
  const { text, link } = await openWith(1280, 'run_cancelled');

  expect(link.getBoundingClientRect().top).toBeGreaterThanOrEqual(
    text.getBoundingClientRect().bottom - 1,
  );
});

test('axe finds nothing in the pop-up with the note', async () => {
  await openWith(320, 'run_cancelled');

  const axe = dialogAxe(
    () => document.querySelector('dialog') as HTMLDialogElement,
  );

  expect(await axe.clean()).toEqual([]);
  expect(await axe.contrastClean()).toEqual([]);
});
