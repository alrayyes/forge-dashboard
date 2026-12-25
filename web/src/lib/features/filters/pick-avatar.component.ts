import axe from 'axe-core';
import { afterEach, expect, test } from 'vitest';
import { cdp } from 'vitest/browser';
import { pickImageNode } from '#lib/label-filter.js';

// An author's picture beside a filter choice, and on a phone's filter chip, is
// an avatar like any other: 24px, in a ring on a light backing (#6856). A
// repository's logo is not an avatar and keeps its own size. Size and ring are
// style, which a real Chromium under the app's stylesheet can see; nothing
// below it computes a box.

afterEach(async () => {
  document.body.replaceChildren();
  document.documentElement.removeAttribute('data-theme');
  await cdp().send('Emulation.setEmulatedMedia', { features: [] });
});

// A picture that never arrives, so it stays in the box to be measured.
const pending = () => 'data:image/svg+xml,<svg';

function draw(kind: 'avatar' | 'logo') {
  const box = pickImageNode(
    { value: 'alice', text: 'alice', imageKind: kind, forge: 'alpha' },
    pending,
  ) as HTMLElement;
  return document.body.appendChild(box);
}

function colour(value: string) {
  const probe = document.body.appendChild(document.createElement('i'));
  probe.style.color = value;
  const computed = getComputedStyle(probe).color;
  probe.remove();
  return computed;
}

const size = (el: Element | null) => {
  const r = el?.getBoundingClientRect();
  return [r?.width, r?.height];
};

for (const scheme of ['light', 'dark']) {
  test(`an author's picture is 24px in a ring on a backing in ${scheme}`, () => {
    document.documentElement.setAttribute('data-theme', scheme);
    const box = draw('avatar');
    const img = box.querySelector('img') as HTMLImageElement;

    expect(size(box)).toEqual([24, 24]);
    expect(size(img)).toEqual([24, 24]);
    const style = getComputedStyle(img);
    expect(style.borderTopWidth).toBe('1px');
    expect(style.borderTopStyle).toBe('solid');
    expect(style.borderTopColor).toBe(colour('var(--control-border)'));
    expect(style.backgroundColor).toBe(colour('var(--avatar-backing)'));
    expect(style.borderRadius).toBe('50%');
  });
}

test('the initial alone is the same 24px circle', () => {
  const box = draw('avatar');
  box.querySelector('img')?.remove();

  expect(size(box)).toEqual([24, 24]);
  expect(getComputedStyle(box).borderTopColor).toBe(
    colour('var(--control-border)'),
  );
});

test('the ring is drawn in forced colours', async () => {
  await cdp().send('Emulation.setEmulatedMedia', {
    features: [{ name: 'forced-colors', value: 'active' }],
  });
  const img = draw('avatar').querySelector('img') as HTMLImageElement;

  expect(getComputedStyle(img).borderTopColor).toBe(colour('CanvasText'));
});

test("a repository's logo keeps its 16px", () => {
  expect(size(draw('logo'))).toEqual([16, 16]);
});

for (const [mode, theme, forced] of [
  ['light', 'light', 'none'],
  ['dark', 'dark', 'none'],
  ['forced colours', 'light', 'active'],
] as const) {
  test(`an author's picture adds nothing to a screen reader and passes axe in ${mode}`, async () => {
    document.documentElement.setAttribute('data-theme', theme);
    await cdp().send('Emulation.setEmulatedMedia', {
      features: [{ name: 'forced-colors', value: forced }],
    });
    const box = draw('avatar');
    expect(box.getAttribute('aria-hidden')).toBe('true');
    const result = await axe.run(box);
    expect(result.violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
  });
}
