import AxeBuilder from '@axe-core/playwright';
import { expect } from '@playwright/test';
import { test } from './server-fixture';

// The Show, Hide and Copy buttons inside a Settings field sit wholly inside the field's
// border, so the border reads as a closed outline all the way round. On a
// phone each button is a 44px target and the field was 44px tall, so a button
// covered the right-hand border.
// https://github.com/alrayyes/forge-dashboard/issues/4850
// The field text also stops short of the first button at every text size, new-token field included.
// https://github.com/alrayyes/forge-dashboard/issues/4863

const WIDTHS = [320, 390, 768, 1280];
const TEXT = [100, 150, 175];
const RING = 3; // 2px outline plus 1px offset

type Box = { x: number; y: number; width: number; height: number };

function inside(inner: Box, outer: Box, pad = 0) {
  return (
    inner.x - pad >= outer.x &&
    inner.y - pad >= outer.y &&
    inner.x + inner.width + pad <= outer.x + outer.width &&
    inner.y + inner.height + pad <= outer.y + outer.height
  );
}

for (const scheme of ['light', 'dark'] as const) {
  for (const width of WIDTHS) {
    for (const text of TEXT) {
      test(`the buttons in Settings fields sit inside them at ${width}px, ${text}% text, ${scheme}`, {
        tag: '@smoke',
      }, async ({ page }) => {
        await page.emulateMedia({ colorScheme: scheme });
        await page.setViewportSize({ width, height: 900 });
        let checked = 0;
        let toggles = 0;
        let revealed = false;
        let sawReveal = false;

        await page.goto('/settings.html');
        const groups = await page
          .locator('.group[id]')
          .evaluateAll((els) => els.map((el) => el.id));
        expect(groups.length).toBeGreaterThan(1);

        for (const group of groups) {
          const url = `/settings.html#${group}`;
          await page.goto(url);
          // Open every disclosure so a field inside one is measured too.
          await page.evaluate(() => {
            for (const d of document.querySelectorAll('details')) d.open = true;
          });
          await page.addStyleTag({ content: `html { font-size: ${text}%; }` });
          if (group === 'integrations') {
            // The new-token field only exists once a token is made.
            await page.fill('#token-label', 'ci script');
            await page.click('#token-form button[type="submit"]');
            await expect(page.locator('#token-reveal-field')).toBeVisible();
            revealed = true;
          }
          const fields = page.locator('.token-input:visible');
          const count = await fields.count();
          for (let i = 0; i < count; i++) {
            const wrap = fields.nth(i);
            const field = wrap.locator('input');
            const buttons = wrap.locator('button');
            const n = await buttons.count();
            if (n === 0) continue;
            // Every comparison reads the field and the button from one
            // synchronous evaluate, so both come from the same frame. Two
            // boundingBox() calls are two round trips, and the page can scroll
            // between them (the hash jump and focus both scroll), which shifts
            // one box against the other by a few pixels (#6000).
            const measure = (j: number) =>
              wrap.evaluate((el, index) => {
                const rect = (e: Element) => {
                  const r = e.getBoundingClientRect();
                  return { x: r.x, y: r.y, width: r.width, height: r.height };
                };
                const input = el.querySelector('input');
                const button = el.querySelectorAll('button')[index];
                const card = input?.closest('.card');
                if (!input || !button || !card) throw new Error('no field');
                const f = rect(input);
                return {
                  button: rect(button),
                  field: f,
                  padding: {
                    x: f.x + 1,
                    y: f.y + 1,
                    width: f.width - 2,
                    height: f.height - 2,
                  },
                  room: parseFloat(getComputedStyle(input).paddingRight),
                  card: rect(card),
                };
              }, j);
            for (let j = 0; j < n; j++) {
              const button = buttons.nth(j);
              const m = await measure(j);
              expect(
                inside(m.button, m.padding),
                `${url} field ${i} button ${j}`,
              ).toBe(true);
              await button.focus();
              const focused = await measure(j);
              expect(
                inside(focused.button, focused.padding, RING),
                `${url} field ${i} button ${j} focus ring`,
              ).toBe(true);
              if (
                await button.evaluate((el) =>
                  el.classList.contains('token-toggle'),
                )
              )
                toggles++;
            }
            // The room kept for the buttons: text in the field must end before
            // the first button starts (#4863). A long value can't be hidden
            // under a button.
            const text = await measure(0);
            expect(
              text.field.x + text.field.width - 1 - text.room,
              `${url} field ${i} text runs under a button`,
            ).toBeLessThanOrEqual(text.button.x);
            await field.focus();
            const ring = await measure(0);
            expect(
              inside(ring.field, ring.card, RING),
              `${url} field ${i} ring`,
            ).toBe(true);
            if ((await wrap.locator('#token-reveal-value').count()) > 0)
              sawReveal = true;
            checked++;
          }
          const results = await new AxeBuilder({ page })
            .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
            .analyze();
          expect(results.violations).toEqual([]);
        }
        // Show on the GitHub and Forgejo token fields, Copy on the MCP address
        // and on the new-token field: four fields, two of them toggles. Each
        // holds one button, so there is no pair to keep apart.
        expect(checked).toBeGreaterThanOrEqual(4);
        expect(toggles).toBeGreaterThanOrEqual(2);
        expect(revealed).toBe(true);
        expect(sawReveal).toBe(true);
      });
    }
  }
}
