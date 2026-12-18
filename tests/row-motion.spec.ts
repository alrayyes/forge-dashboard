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
  await openInitial(page, initial);
  await push(page, [makePR(3), initial[1] ?? makePR(2)]);
  const entering = page.locator('#pr-rows .row', {
    hasText: 'Pull request 3',
  });
  await expect(entering).toHaveCount(1);
  const durations = await entering.evaluate((el) =>
    el.getAnimations().map((a) => a.effect?.getTiming().duration),
  );
  expect(durations).toEqual([250]);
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
