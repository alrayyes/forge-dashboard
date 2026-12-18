import AxeBuilder from '@axe-core/playwright';
import { expect } from '@playwright/test';
import { test } from './server-fixture';
import { makePR, openInitial, push, stubStream } from './stable-rows-helper';

// Rows glide, fade in and fade out when a live update changes the list. The
// suite runs with reduced motion on (playwright.config.ts) so nothing else
// waits on a fade; this spec turns it back on.
//
// Why a browser: the planner and the glide are unit and component tests. Only
// the real page proves the update reaches them, that a leaving row's ghost
// goes, and that the list is accessible once the motion ends.

test.use({ reducedMotion: 'no-preference' });

const initial = [makePR(1), makePR(2)];

test.beforeEach(async ({ page }) => {
  await stubStream(page);
});

test('a row that joins fades in over 250ms and one that leaves leaves no ghost', async ({
  page,
}) => {
  // Record each animation as it starts: reading getAnimations afterwards
  // races the end of a 250ms fade.
  await page.addInitScript(() => {
    const started: { text: string; duration: unknown; leaving: boolean }[] = [];
    (window as unknown as { started: typeof started }).started = started;
    const animate = Element.prototype.animate;
    Element.prototype.animate = function (this: Element, ...args) {
      const timing = args[1];
      started.push({
        text: this.textContent ?? '',
        duration: typeof timing === 'number' ? timing : timing?.duration,
        leaving: this.hasAttribute('data-leaving'),
      });
      return animate.apply(this, args);
    };
  });
  await openInitial(page, initial);
  await push(page, [makePR(3), initial[1] ?? makePR(2)]);
  await expect(
    page.locator('#pr-rows .row', { hasText: 'Pull request 3' }),
  ).toHaveCount(1);
  const started = await page.evaluate(
    () =>
      (
        window as unknown as {
          started: { text: string; duration: unknown; leaving: boolean }[];
        }
      ).started,
  );
  const of = (text: string) => started.filter((s) => s.text.includes(text));
  expect(of('Pull request 3').map((s) => s.duration)).toEqual([250]);
  expect(of('Pull request 1').map((s) => [s.duration, s.leaving])).toEqual([
    [150, true],
  ]);
  await expect(page.locator('#pr-rows [data-leaving]')).toHaveCount(0);
  await expect(page.locator('#pr-rows .row')).toHaveCount(2);
});

test('reduced motion plays nothing', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await openInitial(page, initial);
  await push(page, [makePR(3), ...initial]);
  await expect(page.locator('#pr-rows .row')).toHaveCount(3);
  const playing = await page.evaluate(() =>
    document
      .getElementById('pr-rows')
      ?.getAnimations({ subtree: true })
      .map((a) => (a as CSSAnimation).animationName ?? 'web')
      // The change cue (#7896) is its own, and not a motion.
      .filter((name) => !name.startsWith('cue-')),
  );
  expect(playing).toEqual([]);
});

for (const [width, height, scheme] of [
  [390, 844, 'light'],
  [768, 1024, 'dark'],
  [1280, 900, 'light'],
] as const) {
  test(`the list is accessible after a glide at ${width}px, ${scheme}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height });
    await page.emulateMedia({ colorScheme: scheme });
    await openInitial(page, initial);
    await push(page, [makePR(3), initial[1] ?? makePR(2)]);
    await expect(
      page.locator('#pr-rows .row', { hasText: 'Pull request 3' }),
    ).toHaveCount(1);
    await page.waitForFunction(
      () =>
        document.getElementById('pr-rows')?.getAnimations({ subtree: true })
          .length === 0,
    );
    const results = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    expect(results.violations).toEqual([]);
  });
}
