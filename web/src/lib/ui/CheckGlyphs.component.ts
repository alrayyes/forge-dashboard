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

// A failure with checks still going is one icon: the arc turns and the cross
// inside it stays still (#8599). Held still it is an open arc, not the full
// ring of a finished failure.
async function failingParts() {
  const host = document.createElement('div');
  host.className = 'ci-pill';
  document.body.appendChild(host);
  mount(CheckGlyphs, { target: host, props: { state: 'failing' } });
  const svgs = [...host.querySelectorAll('svg')];
  expect(svgs).toHaveLength(1);
  const [svg] = svgs as [SVGSVGElement];

  return {
    svg,
    animations: [svg, ...svg.children].map(
      (el) => getComputedStyle(el).animationName,
    ),
    ring: svg.querySelector('circle'),
  };
}

test('only the arc of the failing glyph turns', async () => {
  await motion('no-preference');
  const { animations, ring } = await failingParts();

  expect(animations).toEqual(['none', 'check-spin', 'none']);
  expect(ring).toBeNull();
});

test('the failing glyph is still when motion is reduced, and stays an open arc', async () => {
  await motion('reduce');
  const { animations, ring, svg } = await failingParts();

  expect(animations).toEqual(['none', 'none', 'none']);
  expect(ring).toBeNull();
  expect(getComputedStyle(svg).display).not.toBe('none');
  expect(svg.children).toHaveLength(2);
});
