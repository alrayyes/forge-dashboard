import axe from 'axe-core';
import { flushSync, mount, unmount } from 'svelte';
import { afterEach, expect, test } from 'vitest';
import { cdp, page } from 'vitest/browser';
import { renderMarkdown } from '#lib/ui/markdown.js';
import DetailsMarkdown from './DetailsMarkdown.svelte';

// Task list items in the details pop-up show as read-only checkboxes (#1655).
// The markdown is rendered and drawn here under the app's stylesheet, at a
// phone's width, so none of it needs the board behind the dialog.

const mounted: ReturnType<typeof mount>[] = [];

const DESCRIPTION = [
  'Checklist:',
  '',
  '- [x] done item',
  '- [ ] open item with a [link](https://example.org/x)',
  '- plain `[x]` in code, [x] mid-sentence',
  '',
  `- [x] foo\`code\`bar and *em*baz plus a [link](https://example.org/x)tail, ${'then a long wrapped line '.repeat(6)}`,
  '',
  'Not a task: [x] mid-sentence.',
].join('\n');

async function media(name: string, value: string) {
  await cdp().send('Emulation.setEmulatedMedia', {
    features: [{ name, value }],
  });
}

async function draw(text = DESCRIPTION) {
  await page.viewport(360, 740);
  const el = document.body.appendChild(document.createElement('main'));
  const html = await renderMarkdown(text);
  mounted.push(mount(DetailsMarkdown, { target: el, props: { html } }));
  flushSync();
  return el;
}

const box = (name: string) => page.getByRole('checkbox', { name });
const input = (name: string) => box(name).element() as HTMLInputElement;

afterEach(async () => {
  for (const part of mounted.splice(0)) void unmount(part);
  document.body.replaceChildren();
  await cdp().send('Emulation.setEmulatedMedia', { features: [] });
});

for (const scheme of ['light', 'dark'] as const) {
  test(`task list items are read-only checkboxes (${scheme}, 360px)`, async () => {
    await media('prefers-color-scheme', scheme);
    const el = await draw();
    const done = input('done item');
    const open = input('open item with a link');

    expect(el.querySelectorAll('input[type="checkbox"]')).toHaveLength(3);
    expect([done.checked, open.checked]).toEqual([true, false]);
    expect([done.disabled, open.disabled]).toEqual([true, true]);

    // The tick is drawn by CSS: no image, so no data: URL for the policy.
    expect(getComputedStyle(done).backgroundImage).toBe('none');
    expect(getComputedStyle(done, '::before').content).not.toBe('none');

    // A click changes nothing.
    done.click();
    open.click();
    expect([done.checked, open.checked]).toEqual([true, false]);

    // No literal task markers; [x] elsewhere is unchanged.
    const text = el.querySelector('.markdown') as HTMLElement;
    expect(text.textContent).not.toContain('[ ]');
    expect(text.querySelector('code')?.textContent).toBe('[x]');
    expect(text.textContent).toContain('mid-sentence');
    expect(text.textContent).toContain('Not a task: [x] mid-sentence.');

    // The checkbox sits next to its text and nothing scrolls sideways.
    expect(
      document.documentElement.scrollWidth -
        document.documentElement.clientWidth,
    ).toBe(0);
    expect(el.scrollWidth - el.clientWidth).toBe(0);
    expect(done.getBoundingClientRect().width).toBeGreaterThanOrEqual(12);

    const results = await axe.run(el, {
      runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'],
    });
    expect(results.violations).toEqual([]);
  });

  test(`an item with inline formatting flows as normal text (${scheme}, 360px)`, async () => {
    await media('prefers-color-scheme', scheme);
    const inline = `foo\`code\`bar and *em*baz plus a [link](https://example.org/x)tail, ${'then a long wrapped line '.repeat(6)}`;
    const el = await draw(`- [x] ${inline}\n\n${inline}`);
    const labels = el.querySelectorAll<HTMLElement>('label.task');
    expect(labels).toHaveLength(1);
    const label = labels[0];
    const paragraph = el.querySelector('.markdown > p') as HTMLElement;

    // The same text as a plain paragraph is the baseline: a flex label made
    // one-word columns and was far taller. One extra line covers the indent.
    const task = label.getBoundingClientRect();
    expect(
      task.height - paragraph.getBoundingClientRect().height,
    ).toBeLessThanOrEqual(22);
    // The text stays whole: no flex-item gaps inside the words.
    expect(label.textContent).toContain('foocodebar and embaz plus a linktail');
    // The box sits on the first line.
    const tick = label.querySelector('input') as HTMLInputElement;
    expect(tick.getBoundingClientRect().y - task.y).toBeLessThan(12);
    expect(el.scrollWidth - el.clientWidth).toBe(0);
  });
}

test('in forced-colors mode a checked box differs from an unchecked one', async () => {
  await media('forced-colors', 'active');
  await draw();
  const shot = (name: string) =>
    page.elementLocator(input(name)).screenshot({ save: false });

  expect(matchMedia('(forced-colors: active)').matches).toBe(true);
  expect(await shot('done item')).not.toBe(await shot('open item with a link'));
  // The drawn tick is a fixed-colour image that forced colours can't recolour,
  // so the native control (which keeps its own state mark) takes over.
  expect(getComputedStyle(input('done item')).appearance).not.toBe('none');
});
