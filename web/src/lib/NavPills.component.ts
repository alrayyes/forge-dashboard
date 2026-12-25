import axe from 'axe-core';
import { mount, unmount } from 'svelte';
import { afterEach, expect, test } from 'vitest';
import { cdp, page } from 'vitest/browser';
import NavPills from './NavPills.svelte';

// The failed count's icon turns while something it counts is still going
// (#8599): the mark stays still inside a turning arc. Drawn in real Chromium,
// since the animation is a media query.

const emulate = (features: { name: string; value: string }[]) =>
  cdp().send('Emulation.setEmulatedMedia', { features });

const views: ReturnType<typeof mount>[] = [];

afterEach(async () => {
  await emulate([]);
  await page.viewport(1280, 720);
  for (const view of views.splice(0)) unmount(view);
  document.body.replaceChildren();
});

function draw(failedRunning?: number) {
  const nav = document.createElement('nav');
  nav.className = 'app-nav';
  nav.setAttribute('aria-label', 'Pages');
  const link = document.createElement('a');
  link.href = '#pull-requests';
  link.textContent = 'Pull requests ';
  nav.appendChild(link);
  document.body.appendChild(nav);
  views.push(
    mount(NavPills, {
      target: link,
      props: { count: { total: 5, failed: 2, failedRunning } },
    }),
  );
  const svgs = [...link.querySelectorAll('.nav-failed svg')];
  expect(svgs).toHaveLength(1);
  const [svg] = svgs as [SVGSVGElement];

  return {
    svg,
    animations: [svg, ...svg.querySelectorAll('*')].map(
      (el) => getComputedStyle(el).animationName,
    ),
  };
}

test('a failure still going turns only the arc around the still mark', async () => {
  await emulate([{ name: 'prefers-reduced-motion', value: 'no-preference' }]);
  const { animations, svg } = draw(1);

  expect(svg.querySelector('circle')).toBeNull();
  expect(animations.filter((a) => a !== 'none')).toEqual(['nav-spin']);
  expect(animations[0]).toBe('none');
});

test('with reduced motion nothing moves and the arc stays open', async () => {
  await emulate([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
  const { animations, svg } = draw(1);

  expect(animations.every((a) => a === 'none')).toBe(true);
  expect(svg.querySelector('circle')).toBeNull();
  expect(svg.querySelector('.nav-failed-arc')).not.toBeNull();
});

test('a finished failure keeps its still ring', async () => {
  await emulate([{ name: 'prefers-reduced-motion', value: 'no-preference' }]);
  const { animations, svg } = draw();

  expect(animations.every((a) => a === 'none')).toBe(true);
  expect(svg.querySelector('circle')).not.toBeNull();
});

// Forced colours brings its own light palette, so it is scanned over the light
// theme only, as on the CI pill.
for (const [theme, forced] of [
  ['light', 'none'],
  ['dark', 'none'],
  ['light', 'active'],
] as const) {
  test(`no axe violations, ${theme}, forced colours ${forced}`, async () => {
    await emulate([{ name: 'forced-colors', value: forced }]);
    document.documentElement.setAttribute('data-theme', theme);
    draw(1);

    const results = await axe.run(document.body, {
      runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'],
    });
    document.documentElement.removeAttribute('data-theme');

    expect(results.violations).toEqual([]);
  });
}
