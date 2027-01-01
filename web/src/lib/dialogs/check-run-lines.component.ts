import { afterEach, expect, test } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import { mockFetch } from '../../../.storybook/mock-fetch';
import CheckRunOutput from './CheckRunOutput.svelte';

// The numbered lines of a check's output: each number is a button that copies
// its line, the buttons are one tab stop with arrow-key movement, and the
// timestamps and number gutter follow the screen width. The component draws
// itself with the app's styles and a stubbed log read; the dialog around it is
// not needed. Moved from tests/pipeline-run-output.spec.ts (#5931).

const props = {
  name: 'build',
  jobId: 9,
  repo: { forge: 'github' as const, fullName: 'alrayyes/forge-dashboard' },
  runUrl: 'https://github.com/alrayyes/forge-dashboard/runs/9',
  forgeName: 'GitHub',
};

const LONG = 'a'.repeat(300);
const TEXT = [
  '##[group]Run tests',
  '2026-11-13T10:00:01.123Z ok all fine',
  '2026-11-13T10:00:02.000Z ##[error]boom: exit 1',
  LONG,
  'last line',
].join('\n');

let restore: () => void = () => {};
let written: string[] = [];

function clipboard(refuse = false) {
  written = [];
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: refuse
      ? undefined
      : {
          writeText: async (text: string) => {
            written.push(text);
          },
        },
  });
  if (refuse) document.execCommand = () => false;
}

async function open(width = 1280) {
  await page.viewport(width, 900);
  restore = mockFetch([
    {
      match: /\/api\/v1\/checks\/log/,
      body: { text: TEXT, truncated: false },
    },
  ]);
  const screen = await render(CheckRunOutput, props);
  await userEvent.click(
    page.getByRole('button', { name: 'Show output: build' }),
  );
  const output = page.getByRole('region', { name: 'Output: build' });
  await expect
    .poll(() => output.element().querySelectorAll('.run-line').length)
    .toBe(5);

  return { screen, output };
}

const line = (n: number) =>
  page.getByRole('button', { name: `Copy line ${n}`, exact: true });
const timestamps = () => page.getByRole('checkbox', { name: 'Timestamps' });

afterEach(() => {
  restore();
  Reflect.deleteProperty(navigator, 'clipboard');
});

test('every line has a visible number, and the buttons name it', async () => {
  clipboard();
  const { output } = await open();
  await expect
    .element(output.getByRole('button', { name: /^Copy line \d+$/ }).nth(4))
    .toBeVisible();
  expect(
    output.getByRole('button', { name: /^Copy line \d+$/ }).elements(),
  ).toHaveLength(5);
  for (const n of [1, 2, 3, 4, 5]) {
    // The accessible name holds the visible number (WCAG 2.5.3).
    await expect.element(line(n)).toHaveTextContent(String(n));
  }
});

test('a press copies exactly that line, checks it for about two seconds and toasts', async () => {
  clipboard();
  const { output } = await open();
  await userEvent.click(line(3));

  expect(written).toEqual(['boom: exit 1']);
  const toast = page.getByRole('status').filter({ hasText: 'Line 3 copied' });
  await expect.element(toast).toBeVisible();
  // The polite live region is the one that says it.
  await expect.element(toast).toHaveAttribute('aria-live', 'polite');
  const row = output.element().querySelectorAll('.run-line')[2];
  expect(row.classList.contains('run-line-copied')).toBe(true);
  // The number stays on screen in the copied state.
  await expect.element(line(3)).toHaveTextContent('3');
  expect(line(3).element().querySelector('.run-line-check')).not.toBeNull();
  await expect
    .poll(() => row.classList.contains('run-line-copied'), { timeout: 4000 })
    .toBe(false);
  await expect
    .poll(
      () =>
        page.getByRole('status').filter({ hasText: 'Line 3 copied' }).elements()
          .length,
    )
    .toBe(0);
});

test('copying a long line puts the whole line on the clipboard', async () => {
  clipboard();
  await open();
  await userEvent.click(line(4));
  expect(written).toEqual([LONG]);
});

test('the line buttons are one tab stop and the arrows move between them', async () => {
  clipboard();
  const { output } = await open();
  const buttons = output
    .getByRole('button', { name: /^Copy line \d+$/ })
    .elements();
  expect(buttons.filter((b) => b.tabIndex === 0)).toHaveLength(1);

  line(1).element().focus();
  await userEvent.keyboard('{ArrowDown}');
  await expect.element(line(2)).toHaveFocus();
  await userEvent.keyboard('{End}');
  await expect.element(line(5)).toHaveFocus();
  await userEvent.keyboard('{ArrowUp}');
  await expect.element(line(4)).toHaveFocus();
  await expect.element(line(4)).toHaveAttribute('tabindex', '0');
  await expect.element(line(1)).toHaveAttribute('tabindex', '-1');

  // Tab leaves the log: the next stop is not another line button.
  await userEvent.tab();
  expect(
    document.activeElement
      ?.getAttribute('aria-label')
      ?.startsWith('Copy line') ?? false,
  ).toBe(false);
});

test('Enter and Space on a line button copy it', async () => {
  clipboard();
  await open();
  line(5).element().focus();
  await userEvent.keyboard('{Enter}');
  await expect.poll(() => written).toEqual(['last line']);
  line(2).element().focus();
  await userEvent.keyboard(' ');
  await expect.poll(() => written).toEqual(['last line', 'ok all fine']);
});

test('timestamps show on a wide screen and can be switched off', async () => {
  clipboard();
  const { output } = await open(1280);
  await expect.element(timestamps()).toBeChecked();
  await expect
    .element(output.element().querySelector('.run-line-time') as HTMLElement)
    .toBeVisible();
  await userEvent.click(timestamps());
  await expect
    .poll(() => output.element().querySelectorAll('.run-line-time').length)
    .toBe(0);
  // The numbers and the text stay.
  await expect.element(line(2)).toBeVisible();
  expect(output.element().textContent).toMatch(/ok\sall\sfine/);
});

test('on a phone the timestamps start off and the number gutter is 44px', async () => {
  clipboard();
  const { output } = await open(390);
  await expect.element(timestamps()).not.toBeChecked();
  expect(output.element().querySelectorAll('.run-line-time')).toHaveLength(0);
  const width = line(2).element().getBoundingClientRect().width;
  expect(width).toBeGreaterThanOrEqual(44);
  expect(width).toBeLessThanOrEqual(44.5);
  await userEvent.click(timestamps());
  await expect
    .element(output.element().querySelector('.run-line-time') as HTMLElement)
    .toBeVisible();
});

test('a long unbroken token wraps inside the output instead of touching the edge', async () => {
  clipboard();
  const { output } = await open(390);
  const el = output.element();
  expect(el.scrollWidth - el.clientWidth).toBeLessThanOrEqual(0);
});

test('number and timestamp sit on the first text line of a wrapped row', async () => {
  clipboard();
  const { output } = await open(390);
  await userEvent.click(timestamps());
  const row = output.element().querySelectorAll('.run-line')[3];
  // The number's glyph and the text's first line, not the stretched gutter.
  const digits = row.querySelector('.run-line-no')?.lastChild as Text;
  const range = document.createRange();
  range.selectNodeContents(digits);
  const text = row.querySelector('.run-line-text') as HTMLElement;
  const first = document.createRange();
  first.setStart(text.lastChild as Text, 0);
  first.setEnd(text.lastChild as Text, 1);
  expect(text.getClientRects()[0].height).toBeGreaterThan(40);
  expect(
    Math.abs(
      range.getBoundingClientRect().top - first.getBoundingClientRect().top,
    ),
  ).toBeLessThanOrEqual(3);
});

test('a copy that fails says so and leaves no copied state', async () => {
  clipboard(true);
  const { output } = await open();
  await userEvent.click(line(2));
  await expect
    .poll(() => page.getByRole('status').element().textContent)
    .toBe("Couldn't copy line 2.");
  expect(output.element().querySelectorAll('.run-line-copied')).toHaveLength(0);
});
