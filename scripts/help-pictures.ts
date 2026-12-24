// Draws the pictures Help shows (#7564) from the real interface: each one is
// the pull request row the page describes, drawn by the running app from
// made-up facts (help-pictures-facts.ts), once in the light theme and once in
// the dark. The facts are answered in place of the dashboard's API, so nothing
// real can reach a picture.
//
//   BASE_URL=http://localhost:8080 bun run help-pictures
//
// BASE_URL is a running, empty server, as for capture-screenshots. The files
// land in docs/pictures/ (OUT_DIR changes it) as name.webp and name-dark.webp,
// through cwebp, and are committed: Help embeds them in the binary. Open each
// one before you commit it. Each is held to a size budget by `bun run
// lint:help`, so crop tight.
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { chromium, type Locator, type Page } from '@playwright/test';
import { serveChecks } from '../tests/checks-feed-helper';
import { addVirtualAuthenticator } from '../tests/webauthn-helper';
import {
  dashboardWith,
  PICTURES,
  SECTION_PICTURES,
  sectionDashboard,
} from './help-pictures-facts';

const BASE_URL = process.env.BASE_URL || 'http://localhost:8080';
const OUT_DIR =
  process.env.OUT_DIR || path.join(__dirname, '..', 'docs', 'pictures');
// Narrow enough that a row stacks as it does on a phone, so the picture stays
// small and the words large.
const VIEWPORT = { width: 520, height: 800 };
const THEMES = ['light', 'dark'] as const;

// What GET /api/v1/setup answers once an account is connected.
const SETUP_FACTS = {
  refreshed: true,
  github: {
    configured: true,
    installUrl: 'https://github.com/apps/demo-board/installations/new',
    authorized: true,
    account: 'demo-user',
    installations: [
      { id: 1, accountLogin: 'demo-user', saved: true, suspended: false },
    ],
    installationsUnavailable: false,
    repositoryCount: 1,
  },
  forgejo: {
    redirectUri:
      'https://board.example.com/api/v1/connections/forgejo/callback',
    scopes: ['write:repository', 'write:issue', 'read:user'],
    instanceUrl: '',
    linked: false,
    account: '',
    repositoryCount: 0,
    reachable: true,
    choices: null,
  },
};

async function setTheme(page: Page, theme: (typeof THEMES)[number]) {
  await page.evaluate(
    (t) =>
      fetch('/api/v1/settings/theme', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ theme: t }),
      }),
    theme,
  );
}

async function shoot(
  target: Locator,
  name: string,
  theme: (typeof THEMES)[number],
  scratch: string,
) {
  const png = path.join(scratch, `${name}-${theme}.png`);
  await target.screenshot({ path: png });
  const suffix = theme === 'dark' ? '-dark' : '';
  const out = path.join(OUT_DIR, `${name}${suffix}.webp`);
  execFileSync('cwebp', ['-quiet', '-q', '80', '-m', '6', png, '-o', out]);
  console.log(`ok   ${out} (${readFileSync(out).length} bytes)`);
}

async function main() {
  mkdirSync(OUT_DIR, { recursive: true });
  const scratch = mkdtempSync(path.join(tmpdir(), 'help-pictures-'));
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext({
      viewport: VIEWPORT,
      timezoneId: 'UTC',
      locale: 'en-US',
    });
    const page = await context.newPage();
    // The first visit registers the owner, through a virtual passkey.
    await addVirtualAuthenticator(page);
    await page.goto(`${BASE_URL}/login.html`);
    await page.click('#show-register');
    await page.click('#register-submit');
    await page.waitForURL(`${BASE_URL}/`, { timeout: 15_000 });

    await page.route('**/api/v1/dashboard/stream*', (r) => r.abort());
    // A signed-in owner with a connected account, so the board isn't
    // replaced by the setup page.
    await page.route('**/api/v1/setup', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(SETUP_FACTS),
      }),
    );
    await serveChecks(page, () => [
      {
        name: 'test',
        status: 'completed',
        conclusion: 'success',
        url: 'https://github.com/example-org/shop/actions/runs/1/job/1',
        required: true,
      },
    ]);

    for (const picture of PICTURES) {
      await page.route('**/api/v1/dashboard*', (route) =>
        route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(dashboardWith(picture.pullRequest)),
        }),
      );
      for (const theme of THEMES) {
        await setTheme(page, theme);
        await page.goto(`${BASE_URL}/pull-requests.html`);
        await page.waitForFunction(
          (t) => document.documentElement.getAttribute('data-theme') === t,
          theme,
        );
        const row = page.locator('#pr-rows > .row').first();
        // A renamed chip fails here, naming the picture, not as a stale one.
        await row
          .getByText(picture.words ?? picture.chip)
          .first()
          .waitFor();
        await page.waitForLoadState('networkidle');
        await shoot(row, picture.name, theme, scratch);
      }
    }
    await page.route('**/api/v1/dashboard*', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(sectionDashboard()),
      }),
    );
    for (const picture of SECTION_PICTURES) {
      for (const theme of THEMES) {
        await setTheme(page, theme);
        // The board applies the saved theme; Settings then reads it from there.
        await page.goto(`${BASE_URL}/pull-requests.html`);
        await page.waitForFunction(
          (t) => document.documentElement.getAttribute('data-theme') === t,
          theme,
        );
        await page.goto(`${BASE_URL}${picture.page}`);
        const part = page.locator(picture.selector);
        await part.getByText(picture.words).waitFor();
        await page.waitForLoadState('networkidle');
        await shoot(part, picture.name, theme, scratch);
      }
    }
  } finally {
    await browser.close();
    rmSync(scratch, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
