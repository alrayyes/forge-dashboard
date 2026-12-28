// Two projects in a real Chromium, with no Go binary, database or WebAuthn
// setup. `storybook` runs every story, and a story's `play` function is its
// assertions (#3626). `component` runs the `*.component.ts` files, for checks
// that don't belong in the catalogue. `bun run test:components` runs both.
// Pure modules stay under `bun test` (`bun run test:unit`), which doesn't pick
// up either.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { storybookTest } from '@storybook/addon-vitest/vitest-plugin';
import { playwright } from '@vitest/browser-playwright';
import { defineConfig, mergeConfig } from 'vitest/config';
import type { BrowserCommand } from 'vitest/node';
import viteConfig from './vite.config.ts';

const dirname = path.dirname(fileURLToPath(import.meta.url));

// Playwright's mouse keeps its position across tests and files, and hovers
// whatever is drawn under it next. Off the page, it is over nothing (#8081).
const parkPointer: BrowserCommand<[]> = async ({ page }) => {
  await page.mouse.move(-1, -1);
};

// For the Copy tests that read back what was copied.
const allowClipboard: BrowserCommand<[]> = async ({ context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
};

// A grant belongs to the browser context, which every test file shares. Left
// in place, a Copy button writes a ClipboardItem where a test on its own would
// see the write refused and `writeText` called instead (#9018).
const resetPermissions: BrowserCommand<[]> = async ({ context }) => {
  await context.clearPermissions();
};

// A function, because Vitest writes each project's name into its instances.
const browser = () => ({
  enabled: true,
  headless: true,
  // Vitest's default is 60 s. Under load a slow Chromium start should be a
  // slow pass, not a failure, so it is explicit and larger.
  connectTimeout: 180_000,
  provider: playwright(),
  instances: [{ browser: 'chromium' as const }],
});

// The app's own Vite config brings the SvelteKit plugin, so a component
// compiles as it does in the catalogue and in the build.
export default mergeConfig(
  viteConfig,
  defineConfig({
    // Found on first use, Vite would optimise these mid-run and reload the
    // test page (#6841).
    optimizeDeps: {
      include: ['shiki/core', 'shiki/engine/javascript', 'shiki/langs'],
    },
    test: {
      // One file at a time: a busy machine starved parallel iframes of CPU
      // until they missed Vitest's 60 s ready timeout.
      fileParallelism: false,
      // Vitest allows .only unless CI is set, so the hook would pass what CI fails.
      allowOnly: false,
      projects: [
        {
          extends: true,
          plugins: [
            storybookTest({ configDir: path.join(dirname, '.storybook') }),
          ],
          test: { name: 'storybook', browser: browser() },
        },
        {
          extends: true,
          test: {
            name: 'component',
            include: ['src/**/*.component.ts'],
            setupFiles: ['./vitest.setup.component.ts'],
            browser: {
              ...browser(),
              commands: { parkPointer, allowClipboard, resetPermissions },
            },
          },
        },
      ],
    },
  }),
);
