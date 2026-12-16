import { mount, unmount } from 'svelte';
import { afterEach, expect, test } from 'vitest';
import { cdp } from 'vitest/browser';
import CheckGlyphs from './CheckGlyphs.svelte';

// Running draws two shapes in the markup, the spinning arc and a still clock.
// Whichever the visitor's motion setting picks, a container shows exactly one
// (#7685). Drawn in real Chromium with the app stylesheet, since the rule is
// a media query and jsdom would not apply it.

const CONTAINERS = [
  'pipeline-check-status',
  'ci-filter-pill',
  'ci-tally',
  'ci-pill',
  'unstyled',
];

const motion = (value: 'reduce' | 'no-preference') =>
  cdp().send('Emulation.setEmulatedMedia', {
    features: [{ name: 'prefers-reduced-motion', value }],
  });

afterEach(async () => {
  await motion('no-preference');
  document.body.replaceChildren();
});

async function shapesShown(container: string): Promise<string[]> {
  const host = document.createElement('div');
  host.className = container;
  document.body.appendChild(host);
  const view = mount(CheckGlyphs, {
    target: host,
    props: { state: 'running' },
  });
  const shown = [...host.querySelectorAll('svg')]
    .filter((svg) => getComputedStyle(svg).display !== 'none')
    .map((svg) => svg.getAttribute('data-glyph') as string);
  unmount(view);
  return shown;
}

for (const container of CONTAINERS) {
  test(`${container} shows only the still clock when motion is reduced`, async () => {
    await motion('reduce');
    expect(await shapesShown(container)).toEqual(['clock']);
  });

  test(`${container} shows only the spinning arc when motion is allowed`, async () => {
    await motion('no-preference');
    expect(await shapesShown(container)).toEqual(['arc']);
  });
}
