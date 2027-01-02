import axe from 'axe-core';
import { afterEach, expect, test, vi } from 'vitest';
import { page as browser } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import {
  dashboardRead,
  resetDashboardRead,
} from '../data/dashboard-read.svelte.js';
import ErrorPage from './ErrorPage.svelte';

// The error page as the running app shows it, with its Copy button, in both
// themes at the three widths (#6937). Axe has to see the hydrated page, which
// the prerendered files in tests/error-pages.spec.ts are not.

afterEach(() => {
  document.documentElement.removeAttribute('data-theme');
  resetDashboardRead();
  vi.unstubAllGlobals();
});

for (const scheme of ['light', 'dark'] as const) {
  for (const width of [390, 768, 1280]) {
    test(`has no axe violations with Copy, ${scheme} at ${width}`, async () => {
      document.documentElement.setAttribute('data-theme', scheme);
      vi.stubGlobal(
        'fetch',
        async () =>
          new Response(JSON.stringify({ version: '9.2.9' }), { status: 200 }),
      );
      // A long id too, which must wrap rather than overflow at 390.
      dashboardRead.lastError = 'The backend answered with an error (502).';
      dashboardRead.lastErrorStatus = 502;
      dashboardRead.lastErrorRequestId = 'req-'.padEnd(64, 'x');
      await browser.viewport(width, 900);
      const screen = await render(ErrorPage, { status: 500 });
      await expect
        .element(screen.getByRole('button', { name: 'Copy error details' }))
        .toBeVisible();
      await expect.element(screen.getByText(/Request ID: req-/)).toBeVisible();
      const results = await axe.run(document.body, {
        runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'],
      });
      expect(results.violations).toEqual([]);
      expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(
        window.innerWidth,
      );
    });
  }
}
