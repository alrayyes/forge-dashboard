import { deflateSync } from 'node:zlib';
import AxeBuilder from '@axe-core/playwright';
import { expect, type Page } from '@playwright/test';
import { dashboardBody } from './dashboard-body-helper';
import { pullRequestDetailsBody } from './details-body-helper';
import { scrollerOf } from './details-scroller-helper';
import { forgeHealth } from './forge-health-helper';
import { test } from './server-fixture';

// Images embedded in a description load through the server's proxy, and only
// from the item's own forge (#3405). The proxy is mocked: the server side is
// covered by its Go tests.
// Mocks /api/v1/dashboard, /api/v1/pull-requests/details and /api/v1/images.

const reactions = {
  thumbsUp: { count: 0, logins: [] },
  thumbsDown: { count: 0, logins: [] },
};

// A real 2000 x 1000 PNG would be heavy; a 1 x 1 stretched by the browser is
// not the point. This one is 2000 px wide so the width cap is exercised.
function png(width: number, height: number): Buffer {
  const crc = (buf: Buffer) => {
    let c = ~0;
    for (const byte of buf) {
      c ^= byte;
      for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
    }
    return ~c >>> 0;
  };
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(crc(body), body.length + 4);
    return out;
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 0; // greyscale
  const raw = Buffer.alloc((width + 1) * height, 0x90);
  for (let y = 0; y < height; y++) raw[y * (width + 1)] = 0;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

const FORGE_IMAGE = 'https://github.com/user-attachments/assets/wide';
const BROKEN_IMAGE = 'https://github.com/user-attachments/assets/gone';
const TALL_IMAGE = 'https://github.com/user-attachments/assets/tall';
const NEAR_UNDER = 'https://github.com/user-attachments/assets/under';
const NEAR_OVER = 'https://github.com/user-attachments/assets/over';
const SLOW_IMAGE = 'https://github.com/user-attachments/assets/slow';
const STRANGER = 'https://tracker.example.net/pixel.png';
const GIST_IMAGE =
  'https://gist.githubusercontent.com/octo/0123abcd/raw/4567ef/shot.png';
const GIST_BROKEN =
  'https://gist.githubusercontent.com/octo/0123abcd/raw/4567ef/gone.png';
const GIST_LOOKALIKE =
  'https://gist.githubusercontent.com.evil.example/octo/0123abcd/raw/x/shot.png';
const GIST_PAGE = 'https://gist.github.com/octo/0123abcd/raw/x/shot.png';
// Hosts the server's proxy refuses to fetch (403).
const REFUSED = new Set([STRANGER, GIST_LOOKALIKE, GIST_PAGE]);

// WCAG contrast ratio of two opaque `rgb(r, g, b)` computed colors.
function contrast(a: string, b: string): number {
  const luminance = (rgb: string) => {
    const [r, g, bl] = (rgb.match(/\d+/g) ?? []).map((n) => {
      const c = Number(n) / 255;
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

async function openDialog(
  page: Page,
  description: string,
  comments: object[] = [],
) {
  await page.route('**/api/v1/dashboard/stream*', (route) => route.abort());
  await page.route('**/api/v1/dashboard*', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(
        dashboardBody({
          generatedAt: new Date().toISOString(),
          forges: [forgeHealth('github')],
          pullRequests: [
            {
              forge: 'github',
              repo: 'alrayyes/forge-dashboard',
              number: 42,
              title: 'Add structured logging',
              url: 'https://github.com/alrayyes/forge-dashboard/pull/42',
              author: 'ryankes',
              draft: false,
              ci: 'success',
              labels: [],
              createdAt: new Date(Date.now() - 3_600_000).toISOString(),
              updatedAt: new Date().toISOString(),
              mergeStatus: 'mergeable',
              behind: false,
              kind: 'regular',
            },
          ],
          issues: [],
        }),
      ),
    }),
  );
  await page.route('**/api/v1/pull-requests/details*', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(
        pullRequestDetailsBody({
          description: {
            text: description,
            format: 'markdown',
            truncated: false,
            edited: false,
            reactions,
          },
          comments,
          commentCount: comments.length,
          commentsTruncated: false,
          releaseNotes: null,
        }),
      ),
    }),
  );
  const asked: string[] = [];
  const askedFor: URLSearchParams[] = [];
  // The slow image waits for `release()`, so a test can look at the page
  // while the bytes are still on their way.
  let release: () => void = () => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route('**/api/v1/images*', async (route) => {
    const params = new URL(route.request().url()).searchParams;
    const target = params.get('url') ?? '';
    asked.push(target);
    askedFor.push(params);
    if (target === BROKEN_IMAGE || target === GIST_BROKEN)
      return route.fulfill({ status: 404, body: '{}' });
    // The server decides which hosts it will fetch; the page no longer keeps a
    // list (#5240). It answers 403 for any other host, as the real proxy does.
    if (REFUSED.has(target)) return route.fulfill({ status: 403, body: '{}' });
    // A repository page is not an image: the server answers 415 (#7917).
    if (target === BLOB_PAGE)
      return route.fulfill({
        status: 415,
        contentType: 'application/json',
        body: JSON.stringify({
          error: 'that address is not a PNG, JPEG, GIF or WebP image',
        }),
      });
    if (target === SLOW_IMAGE) await gate;
    return route.fulfill({
      status: 200,
      contentType: 'image/png',
      body:
        target === TALL_IMAGE
          ? png(400, 1600)
          : target === NEAR_UNDER
            ? png(1000, 700)
            : target === NEAR_OVER
              ? png(400, 900)
              : png(2000, 600),
    });
  });
  const stranger: string[] = [];
  // By host, not by pattern: the proxy request carries the address in its query.
  await page.route(
    (url) => url.hostname === 'tracker.example.net',
    (route) => {
      stranger.push(route.request().url());
      return route.abort();
    },
  );
  await page.goto('/pull-requests.html');
  await page
    .locator('#pr-rows .row')
    .first()
    .getByRole('button', { name: /^#\d+ / })
    .click();
  const dialog = page.getByRole('dialog', { name: /^Pull request details/ });
  await expect(dialog).toBeVisible();
  return { dialog, asked, askedFor, stranger, release };
}

const DESCRIPTION = [
  `![wide mockup](${FORGE_IMAGE})`,
  '',
  `![gone](${BROKEN_IMAGE})`,
  '',
  `![tracker](${STRANGER})`,
].join('\n');

for (const [scheme, width] of [
  ['light', 1280],
  ['dark', 390],
  ['light', 320],
] as const) {
  test(`images show from the item's forge only (${scheme}, ${width}px)`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: scheme });
    await page.setViewportSize({ width, height: 800 });
    const { dialog, asked, stranger } = await openDialog(page, DESCRIPTION);
    const text = dialog.locator('.details-body .markdown').first();

    // The forge's image is drawn from the server, scaled to fit.
    const image = text.getByRole('img', { name: 'wide mockup' });
    await expect(image).toBeVisible();
    await expect(image).toHaveAttribute(
      'src',
      /^\/api\/v1\/images\?forge=github&url=/,
    );
    await expect
      .poll(async () => {
        const box = await image.boundingBox();
        const body = await dialog.locator('.details-body').boundingBox();
        return !!(box && body && box.width <= body.width);
      })
      .toBe(true);

    // A failed one reads as text, not a broken-image icon.
    await expect(text.getByRole('img', { name: 'gone' })).toHaveCount(0);
    await expect(text).toContainText('Image not available: gone');

    // A stranger's image goes through our proxy only, which refuses it (403);
    // the page then shows a link and never contacts the stranger's host.
    await expect(text.getByRole('link', { name: 'tracker' })).toHaveAttribute(
      'href',
      STRANGER,
    );
    await expect(text.locator('img')).toHaveCount(1);
    expect(stranger).toEqual([]);
    expect(asked).toContain(STRANGER);

    // The image rules must not leak into the dialog's own links.
    const readLinks = () =>
      dialog.evaluate((el) => {
        const probe = document.createElement('span');
        probe.style.color = 'var(--accent)';
        el.append(probe);
        const accent = getComputedStyle(probe).color;
        probe.remove();
        return [...el.querySelectorAll('.details-note a, .open-on-forge')].map(
          (a) => {
            const cs = getComputedStyle(a);
            // The header's button has its own border and ink colour (#8250);
            // only the note links must keep the accent and no border.
            const own = a.matches('.open-on-forge');
            return {
              display: cs.display,
              color: own ? accent : cs.color,
              accent,
              border: own ? '0px' : cs.borderTopWidth,
            };
          },
        );
      });
    await expect
      .poll(async () => (await readLinks()).length)
      .toBeGreaterThan(0);
    await expect
      .poll(async () =>
        (await readLinks()).filter(
          (link) =>
            link.display === 'block' ||
            link.border !== '0px' ||
            link.color !== link.accent,
        ),
      )
      .toEqual([]);

    await expect
      .poll(() => dialog.evaluate((el) => el.scrollWidth - el.clientWidth))
      .toBe(0);

    const results = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
      .analyze();
    expect(results.violations).toEqual([]);
  });
}

for (const width of [390, 1280]) {
  test(`a gist image shows inline, a lookalike host stays a link (${width}px, #3888)`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 800 });
    const { dialog, asked } = await openDialog(
      page,
      [
        `![gist shot](${GIST_IMAGE})`,
        `![gist gone](${GIST_BROKEN})`,
        `![lookalike](${GIST_LOOKALIKE})`,
        `![gist page](${GIST_PAGE})`,
      ].join('\n\n'),
    );
    const text = dialog.locator('.details-body .markdown').first();

    const image = text.getByRole('img', { name: 'gist shot' });
    await expect(image).toBeVisible();
    await expect(image).toHaveAttribute(
      'src',
      /^\/api\/v1\/images\?forge=github&url=https%3A%2F%2Fgist\.githubusercontent\.com%2F/,
    );

    // A missing gist image reads as text, not a broken-image icon.
    await expect(text.getByRole('img', { name: 'gist gone' })).toHaveCount(0);
    await expect(text).toContainText('Image not available: gist gone');

    // The server takes only the exact host and refuses the rest (403), so a
    // lookalike and gist.github.com end as links.
    await expect(text.getByRole('link', { name: 'lookalike' })).toHaveAttribute(
      'href',
      GIST_LOOKALIKE,
    );
    await expect(text.getByRole('link', { name: 'gist page' })).toHaveAttribute(
      'href',
      GIST_PAGE,
    );
    await expect(text.locator('img')).toHaveCount(1);
    expect(asked).toContain(GIST_LOOKALIKE);
    expect(asked).toContain(GIST_PAGE);

    const results = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
      .analyze();
    expect(results.violations).toEqual([]);
  });
}

// A file committed in the repository, linked by its blob address (#7917). The
// server reads it through the contents API; the mocked endpoint stands in.
const BLOB_IMAGE =
  'https://github.com/alrayyes/forge-dashboard/blob/0123456789abcdef0123456789abcdef01234567/docs/audit/after.png?raw=true';
const BLOB_PAGE =
  'https://github.com/alrayyes/forge-dashboard/blob/0123456789abcdef0123456789abcdef01234567/docs/audit/README.md';

for (const width of [390, 1280]) {
  test(`a repository file linked by its blob address shows, a page stays a link (${width}px, #7917)`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 800 });
    const { dialog, askedFor } = await openDialog(
      page,
      [`![after](${BLOB_IMAGE})`, `![notes](${BLOB_PAGE})`].join('\n\n'),
    );
    const text = dialog.locator('.details-body .markdown').first();

    await expect(text.getByRole('img', { name: 'after' })).toBeVisible();
    await expect(text.getByRole('link', { name: 'notes' })).toHaveAttribute(
      'href',
      BLOB_PAGE,
    );
    await expect(text.locator('img')).toHaveCount(1);
    // The server needs the item's repository to accept the address.
    const asked = askedFor.find((p) => p.get('url') === BLOB_IMAGE);
    expect(asked?.get('fullName')).toBe('alrayyes/forge-dashboard');
    expect(asked?.get('forge')).toBe('github');

    const results = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
      .analyze();
    expect(results.violations).toEqual([]);
  });
}

for (const width of [360, 390, 1280]) {
  test(`an image in a comment names that comment to the server (${width}px, #3676)`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 800 });
    const { dialog, askedFor } = await openDialog(
      page,
      `![in the description](${FORGE_IMAGE})`,
      [
        {
          id: '4242',
          author: { login: 'ryankes', avatarUrl: '' },
          createdAt: '2026-10-01T10:00:00Z',
          updatedAt: null,
          edited: false,
          text: `![in a comment](${FORGE_IMAGE}-2)`,
          format: 'markdown',
          truncated: false,
          reactions,
        },
      ],
    );

    await expect(
      dialog.getByRole('img', { name: 'in a comment' }),
    ).toBeVisible();
    await expect(
      dialog.getByRole('img', { name: 'in the description' }),
    ).toBeVisible();
    const byUrl = (url: string) =>
      askedFor.find((p) => p.get('url') === url) as URLSearchParams;
    // A lazy image is visible (its alt text has a box) before its request is
    // made, so wait for both requests rather than reading them at once.
    for (const url of [FORGE_IMAGE, `${FORGE_IMAGE}-2`]) {
      await expect
        .poll(() => askedFor.some((p) => p.get('url') === url))
        .toBe(true);
    }
    expect(byUrl(`${FORGE_IMAGE}-2`).get('comment')).toBe('4242');
    expect(byUrl(FORGE_IMAGE).has('comment')).toBe(false);
    expect(byUrl(FORGE_IMAGE).get('number')).toBe('42');

    const results = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
      .analyze();
    expect(results.violations).toEqual([]);
  });
}

// The in-dialog viewer (#3414) and the height cap with a loading skeleton
// (#3468).
for (const [width, height] of [
  [390, 800],
  [1280, 800],
] as const) {
  test(`an image opens in a lightbox and closes with focus back (${width}px, #3414)`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height });
    const { dialog } = await openDialog(page, `![wide mockup](${FORGE_IMAGE})`);
    const opener = dialog.getByRole('link', { name: 'wide mockup' });
    await expect(opener.getByRole('img')).toBeVisible();
    await opener.focus();
    const popup = page
      .waitForEvent('popup', { timeout: 500 })
      .catch(() => null);
    await page.keyboard.press('Enter');
    expect(await popup).toBeNull();

    const lightbox = page.getByRole('dialog', { name: 'wide mockup' });
    await expect(lightbox).toBeVisible();
    const close = lightbox.getByRole('button', { name: 'Close' });
    await expect(close).toBeFocused();
    const original = lightbox.getByRole('link', {
      name: 'Open original in new tab',
    });
    await expect(original).toHaveAttribute('target', '_blank');
    await expect(original).toHaveAttribute(
      'href',
      /^\/api\/v1\/images\?forge=github&url=/,
    );
    await expect
      .poll(async () => {
        const closeBox = await close.boundingBox();
        return !!(closeBox && closeBox.width >= 44 && closeBox.height >= 44);
      })
      .toBe(true);

    // Tab order is the visual order: title, original, Close, left to right
    // and top to bottom.
    await expect
      .poll(() =>
        lightbox.evaluate((el) => {
          const stops = [
            ...el.querySelectorAll<HTMLElement>('a[href], button'),
          ];
          const pos = stops.map((s) => {
            const r = s.getBoundingClientRect();
            return [Math.round(r.top), Math.round(r.left)];
          });
          // Controls within 24px of each other's top share a row.
          const visual = [...pos].sort((a, b) =>
            Math.abs(a[0] - b[0]) < 24 ? a[1] - b[1] : a[0] - b[0],
          );
          return JSON.stringify(pos) === JSON.stringify(visual);
        }),
      )
      .toBe(true);

    // Nothing sideways, the image contained.
    await expect
      .poll(() => lightbox.evaluate((el) => el.scrollWidth - el.clientWidth))
      .toBe(0);
    const img = lightbox.getByRole('img', { name: 'wide mockup' });
    await expect
      .poll(async () => {
        const imgBox = await img.boundingBox();
        return !!(imgBox && imgBox.width <= width);
      })
      .toBe(true);

    // Page behind is inert and does not scroll.
    await expect
      .poll(() =>
        page.evaluate(() =>
          document.querySelector('dialog.image-lightbox')?.matches(':modal'),
        ),
      )
      .toBe(true);

    const results = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
      .analyze();
    expect(results.violations).toEqual([]);

    // Focus trap: Tab cycles through the lightbox's own controls only.
    const inside = () =>
      lightbox.evaluate((el) => el.contains(document.activeElement));
    for (let i = 0; i < 6; i++) {
      await page.keyboard.press('Tab');
      expect(await inside()).toBe(true);
    }
    for (let i = 0; i < 6; i++) {
      await page.keyboard.press('Shift+Tab');
      expect(await inside()).toBe(true);
    }

    // Escape closes only the lightbox, and focus goes back to the image.
    await page.keyboard.press('Escape');
    await expect(lightbox).toBeHidden();
    await expect(dialog).toBeVisible();
    await expect(opener).toBeFocused();

    // The Close button does the same.
    await opener.click();
    await expect(lightbox).toBeVisible();
    await lightbox.getByRole('button', { name: 'Close' }).click();
    await expect(lightbox).toBeHidden();
    await expect(opener).toBeFocused();
  });
}

for (const width of [320, 390, 1280]) {
  test(`a tall image is capped and holds its space while loading (${width}px, #3468)`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 800 });
    const { dialog } = await openDialog(page, `![tall](${TALL_IMAGE})`);
    const image = dialog.locator('.details-body').getByRole('img', {
      name: 'tall',
    });
    await expect(image).toBeVisible();
    await expect(image).toHaveClass(/md-image-loaded/);
    await expect
      .poll(async () => {
        const box = await image.boundingBox();
        return !!(box && box.height <= 480);
      })
      .toBe(true);

    // Before the bytes arrive, the image sits in a skeleton of set height.
    await expect
      .poll(() =>
        page.evaluate(() => {
          const img = document.createElement('img');
          img.className = 'md-image';
          const host = document.querySelector('.details-body .markdown');
          host?.append(img);
          const h = img.getBoundingClientRect().height;
          img.remove();
          return h;
        }),
      )
      .toBeGreaterThanOrEqual(120);

    const results = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
      .analyze();
    expect(results.violations).toEqual([]);
  });
}

test('an image already in the cache drops its skeleton (#3468)', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 800 });
  const { dialog } = await openDialog(page, `![wide mockup](${FORGE_IMAGE})`);
  const image = dialog.locator('.details-body').getByRole('img');
  await expect(image).toHaveClass(/md-image-loaded/);
  // Close and open again: the browser now has the bytes, so the image is
  // complete before anything listens for its load.
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await page
    .locator('#pr-rows .row')
    .first()
    .getByRole('button', { name: /^#\d+ / })
    .click();
  await expect(dialog).toBeVisible();
  await expect(image).toBeVisible();
  await expect(image).toHaveClass(/md-image-loaded/);
});

test('the skeleton holds until the image really loads (#3468)', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 800 });
  const { dialog, release } = await openDialog(page, `![slow](${SLOW_IMAGE})`);
  const image = dialog.locator('.details-body').getByRole('img', {
    name: 'slow',
  });
  await expect(image).not.toHaveClass(/md-image-loaded/);
  await expect
    .poll(async () => {
      const waiting = await image.boundingBox();
      return !!(waiting && waiting.height >= 120);
    })
    .toBe(true);
  release();
  await expect(image).toHaveClass(/md-image-loaded/);
});

// A visible way to open a capped image, for people with no hover (#3835).
for (const [width, height] of [
  [360, 800],
  [390, 800],
  [1280, 800],
] as const) {
  test(`a capped image shows a View larger control, an uncapped one does not (${width}px, #3835)`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height });
    const { dialog } = await openDialog(
      page,
      `![tall](${TALL_IMAGE})\n\n![wide mockup](${FORGE_IMAGE})`,
    );
    const body = dialog.locator('.details-body');
    await expect(body.getByRole('img', { name: 'tall' })).toHaveClass(
      /md-image-loaded/,
    );
    await expect(body.getByRole('img', { name: 'wide mockup' })).toHaveClass(
      /md-image-loaded/,
    );

    // Only the capped one gets a control; its name holds the visible text.
    const expand = body.getByRole('button', { name: /^View larger/ });
    await expect(expand).toHaveCount(1);
    await expect(expand).toBeVisible();
    await expect(expand).toContainText('View larger');
    expect(await expand.getAttribute('aria-label')).toBeNull();
    const name = await expand.evaluate((el) => el.textContent?.trim() ?? '');
    expect(name.startsWith('View larger')).toBe(true);
    await expect
      .poll(async () => {
        const box = await expand.boundingBox();
        return !!(box && box.height >= 44);
      })
      .toBe(true);
    if (width <= 390)
      await expect
        .poll(async () => {
          const box = await expand.boundingBox();
          return !!(box && box.width >= 44);
        })
        .toBe(true);

    // It follows its image in the DOM and on screen.
    await expect
      .poll(() =>
        expand.evaluate((el) => {
          const link = el.previousElementSibling;
          return {
            afterImage: !!link?.querySelector('img.md-image'),
            below:
              el.getBoundingClientRect().top >=
              (link?.getBoundingClientRect().bottom ?? Infinity) - 1,
          };
        }),
      )
      .toEqual({ afterImage: true, below: true });

    // It opens the viewer, and Close puts focus back on the control.
    await expand.focus();
    await page.keyboard.press('Enter');
    const lightbox = page.getByRole('dialog', { name: 'tall' });
    await expect(lightbox).toBeVisible();
    await lightbox.getByRole('button', { name: 'Close' }).click();
    await expect(lightbox).toBeHidden();
    await expect(expand).toBeFocused();

    for (const scheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme: scheme });
      const results = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
        .analyze();
      expect(results.violations).toEqual([]);
    }
    await page.emulateMedia({ forcedColors: 'active' });
    const forced = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
      .analyze();
    // The one finding left is axe misreading the Merge button, not a real
    // mismatch. In forced colors Chromium paints the text in ButtonText on
    // ButtonFace, but still reports the author's -webkit-text-fill-color as
    // the computed fill, and axe reads that property before `color`. So it
    // judges the button's own ink (#06181a) against the forced black. The
    // check below asserts the colors the browser really uses instead.
    const merge = '#dlg-merge-arm-github-alrayyes-forge_hdashboard-42';
    const isMerge = (n: { target: unknown[] }) => n.target.join(' ') === merge;
    // Which bucket axe files that misread under depends on the page layout
    // behind the dialog, not on the button. Its overlap heuristic can't tell
    // what covers the button (nothing does) and, depending on how the header
    // wraps, files the same finding under `violations` or under `incomplete`
    // ("overlapped by another element"). So accept it from either bucket,
    // at most once (a modal now locks the page behind it, and with that
    // layout axe may not raise it at all); any other violation still fails
    // below.
    const misread = [...forced.violations, ...forced.incomplete].filter(
      (v) => v.id === 'color-contrast' && v.nodes.some(isMerge),
    );
    expect(misread.length).toBeLessThanOrEqual(1);
    expect(
      forced.violations.filter(
        (v) =>
          !(
            v.id === 'color-contrast' &&
            v.nodes.length === 1 &&
            isMerge(v.nodes[0])
          ),
      ),
    ).toEqual([]);
    await expect
      .poll(async () => {
        const painted = await page.locator(merge).evaluate((el) => {
          const style = getComputedStyle(el);
          return [style.color, style.backgroundColor];
        });
        return contrast(painted[0], painted[1]);
      })
      .toBeGreaterThanOrEqual(4.5);
  });
}

test('the page behind the viewer does not scroll (#3835)', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 600 });
  const filler = Array.from({ length: 40 }, (_, i) => `Line ${i}.`).join(
    '\n\n',
  );
  const { dialog } = await openDialog(
    page,
    `${filler}\n\n![tall](${TALL_IMAGE})\n\n${filler}`,
  );
  const body = dialog.locator('.details-body');
  const image = body.getByRole('img', { name: 'tall' });
  await image.scrollIntoViewIfNeeded();
  await expect(image).toHaveClass(/md-image-loaded/);
  await body.getByRole('button', { name: /^View larger/ }).click();
  const lightbox = page.getByRole('dialog', { name: 'tall' });
  await expect(lightbox).toBeVisible();

  const scroller = scrollerOf(page, dialog);
  const top = await scroller.evaluate((el) => el.scrollTop);
  expect(top).toBeGreaterThan(0);
  // Wheel over the scroll area itself, the thing that would scroll.
  const rect = await scroller.boundingBox();
  await page.mouse.move((rect?.x ?? 0) + 6, (rect?.y ?? 0) + 6);
  await page.mouse.wheel(0, 400);
  await page.waitForTimeout(200);
  expect(await scroller.evaluate((el) => el.scrollTop)).toBe(top);
});

// Just under and just over the cap, where rounding and the parent's width used
// to decide wrongly (#3835).
for (const width of [360, 390]) {
  test(`the control follows the cap exactly (${width}px, #3835)`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    const { dialog } = await openDialog(
      page,
      `![under](${NEAR_UNDER})\n\n![over](${NEAR_OVER})`,
    );
    const body = dialog.locator('.details-body');
    for (const name of ['under', 'over'])
      await expect(body.getByRole('img', { name })).toHaveClass(
        /md-image-loaded/,
      );
    // 1000 x 700 shrinks by width to well under the cap: no button.
    await expect
      .poll(
        async () =>
          (await body.getByRole('img', { name: 'under' }).boundingBox())
            ?.height,
      )
      .toBeLessThan(480);
    await expect(
      body.getByRole('button', { name: /^View larger/ }),
    ).toHaveCount(1);
    await expect(
      body.getByRole('button', { name: 'View larger over' }),
    ).toHaveCount(1);
  });
}
