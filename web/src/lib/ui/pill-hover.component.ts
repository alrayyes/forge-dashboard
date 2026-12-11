import { afterEach, expect, test } from 'vitest';
import { userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import MilestoneChip from './MilestoneChip.svelte';

// Whether a pill underlines on hover is the page's stylesheet speaking, so
// only a real browser with that stylesheet can tell: a unit test sees no
// computed style, and the Playwright journeys would pay a whole app for it.

afterEach(() => document.body.replaceChildren());

const decoration = (el: Element) => getComputedStyle(el).textDecorationLine;

function pill(html: string): HTMLElement {
  const host = document.createElement('div');
  host.innerHTML = html;
  document.body.append(host);
  return host.firstElementChild as HTMLElement;
}

test('the milestone chip underlines on hover and keeps its pointer', async () => {
  const screen = await render(MilestoneChip, {
    title: 'v2',
    id: 'chip',
    targets: [{ forge: 'forge', repo: 'o/a', number: 1 }],
    onOpenIssue: () => {},
    onOpenLinked: () => {},
  });
  const chip = screen.container.querySelector(
    'button.milestone-chip',
  ) as HTMLElement;
  expect(decoration(chip)).toBe('none');
  await userEvent.hover(chip);
  expect(decoration(chip)).toBe('underline');
  expect(getComputedStyle(chip).cursor).toBe('pointer');
});

test('a pull request pill underlines on hover', async () => {
  const link = pill(
    '<a class="linked-pr" href="#x">closes <span class="linked-pr-ref">o/a#1</span></a>',
  );
  await userEvent.hover(link);
  expect(decoration(link)).toBe('underline');
});

test('an inert pill keeps its text plain and the default cursor on hover', async () => {
  const label = pill('<span class="label-chip">bug</span>');
  await userEvent.hover(label);
  expect(decoration(label)).toBe('none');
  expect(getComputedStyle(label).cursor).not.toBe('pointer');
});

test('a "+N more" pill underlines on hover', async () => {
  const more = pill(
    '<button class="linked-pr-more" type="button">+2 more</button>',
  );
  await userEvent.hover(more);
  expect(decoration(more)).toBe('underline');
});
