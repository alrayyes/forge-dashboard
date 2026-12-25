import axe from 'axe-core';
import { afterEach, expect, test } from 'vitest';
import { render } from 'vitest-browser-svelte';
import RefChip from './RefChip.svelte';
import '../../style.css';

// One shape for a branch, a release tag and a deployed version (#8252).

afterEach(() => {
  document.body.replaceChildren();
  delete document.documentElement.dataset.theme;
});

const chipOf = (c: HTMLElement) => c.querySelector('.ref-chip') as HTMLElement;
const words = (el: Element) =>
  (el.textContent ?? '').replace(/\s+/g, ' ').trim();

test('a plain chip is a pill, 20px tall, with an icon and monospace text', async () => {
  const { container } = await render(RefChip, { icon: 'tag', text: 'v2.4.1' });
  const chip = chipOf(container);

  expect(chip.tagName).toBe('SPAN');
  expect(chip.querySelector('svg.attr-icon')).not.toBeNull();
  const style = getComputedStyle(chip);
  expect(style.borderTopLeftRadius).toBe('999px');
  expect(style.fontFamily).toContain('IBM Plex Mono');
  expect(chip.getBoundingClientRect().height).toBe(20);
});

test('a prefix is heard, not seen, so a screen reader reads "Branch main"', async () => {
  const { container } = await render(RefChip, {
    icon: 'branch',
    text: 'main',
    prefix: 'Branch',
  });
  const chip = chipOf(container);

  expect(words(chip)).toBe('Branch main');
  expect(chip.querySelector('.sr-only')?.textContent?.trim()).toBe('Branch');
  expect(chip.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
});

test('with a handler the chip is a native button, 24px, that calls it', async () => {
  let opened = 0;
  const { container } = await render(RefChip, {
    icon: 'tag',
    text: 'v2.4.1',
    label: 'Latest release v2.4.1, open details',
    haspopup: true,
    testid: 'tag-chip',
    onclick: () => {
      opened += 1;
    },
  });
  const button = container.querySelector('button') as HTMLButtonElement;

  expect(button.getAttribute('type')).toBe('button');
  expect(button.getAttribute('aria-label')).toBe(
    'Latest release v2.4.1, open details',
  );
  expect(button.getAttribute('aria-haspopup')).toBe('dialog');
  expect(button.getAttribute('data-testid')).toBe('tag-chip');
  expect(chipOf(container).getBoundingClientRect().height).toBe(24);
  button.click();
  expect(opened).toBe(1);
});

// #8613 reverses #8252's underline: the chip is boxed, and a ring is its cue.
test('a button chip is not underlined, like the package pills beside it', async () => {
  const { container } = await render(RefChip, {
    icon: 'tag',
    text: 'v2.4.1',
    onclick: () => {},
  });

  expect(
    getComputedStyle(container.querySelector('.ref-chip-text') as Element)
      .textDecorationLine,
  ).toBe('none');
});

test('a long name is cut to one line inside its box', async () => {
  const { container } = await render(RefChip, {
    icon: 'branch',
    text: 'feature/a-very-long-branch-name-that-goes-on-and-on-and-on-and-on',
  });
  const host = container.parentElement as HTMLElement;
  host.style.width = '160px';
  const chip = chipOf(container);

  expect(chip.getBoundingClientRect().width).toBeLessThanOrEqual(160);
  expect(chip.getBoundingClientRect().height).toBe(20);
});

for (const theme of ['light', 'dark']) {
  test(`axe is clean in the ${theme} theme`, async () => {
    document.documentElement.dataset.theme = theme;
    const { container } = await render(RefChip, {
      icon: 'tag',
      text: 'v2.4.1',
      onclick: () => {},
    });
    await render(RefChip, { icon: 'branch', text: 'main', prefix: 'Branch' });

    const results = await axe.run(container.ownerDocument.body, {
      runOnly: ['wcag2a', 'wcag2aa', 'wcag21aa'],
    });
    expect(results.violations).toEqual([]);
  });
}
