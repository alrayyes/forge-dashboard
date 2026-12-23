import axe from 'axe-core';
import { createRawSnippet } from 'svelte';
import { afterEach, expect, test } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import DialogHeader from './DialogHeader.svelte';
import '../../style.css';

// The one header every simple dialog draws (#8320): a heading on the left and
// the shared close X in the top-right corner.

afterEach(() => {
  document.body.replaceChildren();
});

const text = (html: string) => createRawSnippet(() => ({ render: () => html }));
const base = { title: 'Filters', titleId: 'demo-title', closeLabel: 'Close' };

test('draws an h2 with the given id and the shared close X', async () => {
  const { container } = await render(DialogHeader, base);
  const h2 = container.querySelector('h2') as HTMLElement;
  const x = container.querySelector('button') as HTMLElement;

  expect(h2.id).toBe('demo-title');
  expect(h2.textContent?.trim()).toBe('Filters');
  expect(x.classList.contains('dialog-close')).toBe(true);
  expect(x.getAttribute('aria-label')).toBe('Close');
  expect(x.getAttribute('type')).toBe('button');
  expect(x.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
});

test('the X is a 44px target at the right edge, level with the heading', async () => {
  const { container } = await render(DialogHeader, base);
  const head = container.querySelector('.dialog-header') as HTMLElement;
  const h2 = container.querySelector('h2') as HTMLElement;
  const x = container.querySelector('button') as HTMLElement;
  const box = x.getBoundingClientRect();

  expect(box.width).toBe(44);
  expect(box.height).toBe(44);
  expect(Math.round(head.getBoundingClientRect().right - box.right)).toBe(0);
  expect(h2.getBoundingClientRect().left).toBeLessThan(box.left);
});

test('the X calls onclose and takes the id the caller gives it', async () => {
  let closed = 0;
  const { container } = await render(DialogHeader, {
    ...base,
    closeId: 'demo-close',
    onclose: () => (closed += 1),
  });
  const x = container.querySelector('button') as HTMLElement;

  expect(x.id).toBe('demo-close');
  x.click();
  expect(closed).toBe(1);
});

test('extra classes land on the header, the heading and the X', async () => {
  const { container } = await render(DialogHeader, {
    ...base,
    class: 'my-head',
    titleClass: 'my-title',
    closeClass: 'my-x',
  });

  expect(container.querySelector('.dialog-header.my-head')).not.toBeNull();
  expect(container.querySelector('h2.my-title')).not.toBeNull();
  expect(container.querySelector('button.dialog-close.my-x')).not.toBeNull();
});

test('children sit under the heading, beside snippets next to it', async () => {
  const { container } = await render(DialogHeader, {
    ...base,
    beside: text('<span class="chip">Open</span>'),
    children: text('<p class="sub">acme/widgets</p>'),
  });
  const h2 = container.querySelector('h2') as HTMLElement;
  const chip = container.querySelector('.chip') as HTMLElement;
  const sub = container.querySelector('.sub') as HTMLElement;

  expect(chip.getBoundingClientRect().left).toBeGreaterThan(
    h2.getBoundingClientRect().left,
  );
  expect(chip.getBoundingClientRect().top).toBeLessThan(
    sub.getBoundingClientRect().top,
  );
  expect(sub.getBoundingClientRect().top).toBeGreaterThan(
    h2.getBoundingClientRect().bottom - 1,
  );
});

test('a long unbroken heading wraps and keeps the X in view', async () => {
  const { container } = await render(DialogHeader, {
    ...base,
    title: 'x'.repeat(200),
  });
  const x = container.querySelector('button') as HTMLElement;

  expect(x.getBoundingClientRect().right).toBeLessThanOrEqual(
    window.innerWidth,
  );
});

test('keeps the X in view and 44px in a short phone window and a small one', async () => {
  for (const [w, h] of [
    [740, 320],
    [480, 270],
  ]) {
    await page.viewport(w, h);
    const { container } = await render(DialogHeader, {
      ...base,
      title: 'A fairly long heading that has to wrap in a narrow window',
      align: 'start',
    });
    const box = (
      container.querySelector('button') as HTMLElement
    ).getBoundingClientRect();

    expect(box.width).toBe(44);
    expect(box.height).toBe(44);
    expect(box.right).toBeLessThanOrEqual(window.innerWidth);
    expect(box.bottom).toBeLessThanOrEqual(window.innerHeight);
    document.body.replaceChildren();
  }
});

test('has no axe violations', async () => {
  const { container } = await render(DialogHeader, base);
  const result = await axe.run(container);

  expect(result.violations).toEqual([]);
});
