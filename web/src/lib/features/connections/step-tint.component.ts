import axe from 'axe-core';
import { afterEach, expect, test } from 'vitest';
import { cdp } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import InstallSteps from './InstallSteps.svelte';

// The step you are on is state, not something to press, so its marker is a
// tint and not the solid accent of a primary action (#6851). A browser test is
// the lowest layer that can see it: the colour comes from the cascade and
// color-mix(). https://www.w3.org/TR/WCAG22/#contrast-minimum

afterEach(async () => {
  document.documentElement.removeAttribute('data-theme');
  await cdp().send('Emulation.setEmulatedMedia', { features: [] });
});

const marker = () =>
  document.querySelector('[aria-current="step"] .marker') as HTMLElement;

const solidAccent = () => {
  const probe = document.body.appendChild(document.createElement('span'));
  probe.style.color = 'var(--accent)';
  const value = getComputedStyle(probe).color;
  probe.remove();
  return value;
};

for (const scheme of ['light', 'dark'] as const) {
  test(`the current step's marker is a tint, ${scheme}`, async () => {
    document.documentElement.setAttribute('data-theme', scheme);
    await render(InstallSteps, {});
    expect(getComputedStyle(marker()).backgroundColor).not.toBe(solidAccent());
    const { violations } = await axe.run(document.body, {
      runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'],
      rules: { region: { enabled: false } },
    });
    expect(violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
  });
}

test('forced colours rings the current step and no other', async () => {
  await cdp().send('Emulation.setEmulatedMedia', {
    features: [{ name: 'forced-colors', value: 'active' }],
  });
  await render(InstallSteps, {});
  expect(getComputedStyle(marker()).outlineStyle).toBe('solid');
  for (const other of document.querySelectorAll(
    'li:not([aria-current]) .marker',
  ))
    expect(getComputedStyle(other).outlineStyle).toBe('none');
});
