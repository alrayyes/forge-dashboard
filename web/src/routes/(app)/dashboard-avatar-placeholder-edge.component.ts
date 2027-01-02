import axe from 'axe-core';
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  test,
  vi,
} from 'vitest';
import { cdp, page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import {
  resetDashboardRead,
  settleDashboardRead,
} from '#lib/data/dashboard-read.svelte.js';
import { detailsCache } from '#lib/data/details-cache.js';
import { resetForgeCapabilities } from '#lib/data/forges.js';
import { teachShippedForges } from '#lib/data/forges-fixture.js';
import FIXTURE from '#lib/settings-page.fixture.json';
import { dashboardBody } from '../../../../tests/dashboard-body-helper';
import { pullRequestDetailsBody } from '../../../../tests/details-body-helper';
import generated from '../../../../tests/generated/forge-capabilities.json';
import PullRequests from './pull-requests/+page.svelte';
import Settings from './settings/+page.svelte';

// An initial placeholder takes the same box as a picture, but a faint edge on
// a faint fill left only the letter to see, so it read as smaller. Its edge
// has to stand out from what is behind it.
// https://github.com/alrayyes/forge-dashboard/issues/5008
//
// The real Pull requests page and the Repositories section are mounted over a
// stand-in server, with the app's styles. Moved whole from
// tests/avatar-placeholder-edge.spec.ts (#5931).

const table = generated as { forges: Record<string, object> };
const AVATAR = 'https://avatars.githubusercontent.com/u/1';
const LOGO = 'https://repository-images.githubusercontent.com/1/alice';
const NOW = new Date().toISOString();
const IMAGE = btoa(
  '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" fill="#c0392b"/></svg>',
);

// A new address for every test, so no picture comes out of the browser's cache
// and skips the stand-in below.
let run = 0;
let avatarUrl = AVATAR;
let logoUrl = LOGO;

function pr(number: number, author: string, authorAvatarUrl: string) {
  return {
    forge: 'github',
    repo: `acme/${author}`,
    number,
    title: `Pull request by ${author}`,
    url: `https://github.com/acme/${author}/pull/${number}`,
    author,
    authorAvatarUrl,
    draft: false,
    ci: 'success',
    labels: [],
    createdAt: NOW,
    updatedAt: new Date(Date.now() - number * 1000).toISOString(),
    mergeStatus: 'mergeable',
  };
}

const prs = () => [pr(1, 'alice', avatarUrl), pr(2, 'carol', '')];

const repo = (name: string, logoUrl?: string) => ({
  forge: 'github',
  logoUrl,
  fullName: `acme/${name}`,
  url: `https://github.com/acme/${name}`,
  hasWebhook: false,
  canManageWebhooks: false,
  ignored: false,
  ignoredPRs: false,
  ignoredIssues: false,
  autoUpdateBranch: false,
});

function comment(id: string, login: string, avatarUrl: string) {
  return {
    id,
    author: { login, avatarUrl },
    createdAt: NOW,
    updatedAt: null,
    edited: false,
    text: `Comment by ${login}`,
    format: 'markdown',
    truncated: false,
    reactions: {
      thumbsUp: { count: 0, logins: [] },
      thumbsDown: { count: 0, logins: [] },
    },
  };
}

const noReactions = {
  thumbsUp: { count: 0, logins: [] },
  thumbsDown: { count: 0, logins: [] },
};

const answer = () =>
  dashboardBody({
    generatedAt: NOW,
    forges: [
      {
        forge: 'github',
        reachable: true,
        repoCount: 2,
        capabilities: { ...table.forges.github },
      },
    ],
    pullRequests: prs(),
    issues: [],
    openIssueCount: 0,
    repos: [repo('alice', logoUrl), repo('carol')],
    hiddenDrafts: 0,
  });

const details = () =>
  pullRequestDetailsBody({
    description: {
      text: 'A change.',
      format: 'markdown',
      truncated: false,
      edited: false,
      reactions: noReactions,
    },
    comments: [comment('c1', 'alice', avatarUrl), comment('c2', 'carol', '')],
    commentCount: 2,
    commentsTruncated: false,
    releaseNotes: null,
  });

// What the Settings page reads besides the list, as a fresh server gives it.
const bodies: Record<string, () => unknown> = {
  ...Object.fromEntries(
    Object.entries(FIXTURE.answers).map(([path, body]) => [path, () => body]),
  ),
  '/api/v1/tokens': () => [],
  '/api/v1/dashboard': answer,
  '/api/v1/status': () => ({ phase: 'ready', version: 'dev' }),
  '/api/v1/settings/filter-state': () => ({}),
  '/api/v1/packages': () => ({ packages: [], registryReleases: [] }),
  '/api/v1/pull-requests/details': details,
};

const realFetch = window.fetch;
let unstubbed: string[] = [];

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

// An <img> load is not a fetch, so the image proxy is stood in for in the
// browser itself. The request must name the forge of the row.
type Paused = { requestId: string; request: { url: string } };
const session = () =>
  cdp() as unknown as {
    send(method: string, params?: object): Promise<unknown>;
    on(event: string, listener: (e: Paused) => void): void;
    off(event: string, listener: (e: Paused) => void): void;
  };
// What becomes of the author's picture; a logo is always served.
let avatarAnswer: 'serve' | 'hold' | 'fail' = 'serve';

const held: string[] = [];

function image({ requestId, request }: Paused) {
  const url = new URL(request.url);
  const target = url.searchParams.get('url') ?? '';
  // An earlier test's page may still be asking for its own pictures.
  const known = target.startsWith(AVATAR) || target.startsWith(LOGO);
  if (!known || url.searchParams.get('forge') !== 'github') {
    unstubbed.push(`GET ${url.pathname}${url.search}`);
    void session().send('Fetch.failRequest', {
      requestId,
      errorReason: 'Failed',
    });
    return;
  }
  if (target.startsWith(AVATAR) && avatarAnswer === 'hold') {
    held.push(requestId);
    return;
  }
  if (target.startsWith(AVATAR) && avatarAnswer === 'fail') {
    void session().send('Fetch.failRequest', {
      requestId,
      errorReason: 'Failed',
    });
    return;
  }
  void session().send('Fetch.fulfillRequest', {
    requestId,
    responseCode: 200,
    responseHeaders: [{ name: 'Content-Type', value: 'image/svg+xml' }],
    body: IMAGE,
  });
}

function clearState() {
  for (const cookie of document.cookie.split(';')) {
    const name = cookie.split('=')[0].trim();
    // biome-ignore lint/suspicious/noDocumentCookie: clearing test state
    if (name) document.cookie = `${name}=; max-age=0; path=/`;
  }
  localStorage.clear();
  sessionStorage.clear();
}

beforeEach(async () => {
  run += 1;
  avatarUrl = `${AVATAR}?run=${run}`;
  logoUrl = `${LOGO}?run=${run}`;
  avatarAnswer = 'serve';
  clearState();
  resetDashboardRead();
  detailsCache.clear();
  teachShippedForges();
  // The live stream never connects: the page draws what the read answered.
  vi.stubGlobal(
    'EventSource',
    class {
      addEventListener() {}
      removeEventListener() {}
      close() {}
    },
  );
  window.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    const path = new URL(url, window.location.origin).pathname;
    const body = bodies[path];
    if (body !== undefined) return Promise.resolve(json(body()));
    unstubbed.push(`${init?.method ?? 'GET'} ${path}`);
    return Promise.resolve(json({ error: 'not stubbed' }, 404));
  }) as typeof fetch;
});

beforeAll(async () => {
  session().on('Fetch.requestPaused', image);
  await session().send('Fetch.enable', {
    patterns: [{ urlPattern: '*/api/v1/images*' }],
  });
});

afterAll(async () => {
  await session().send('Fetch.disable');
  session().off('Fetch.requestPaused', image);
});

afterEach(async () => {
  for (const requestId of held.splice(0))
    await session().send('Fetch.failRequest', {
      requestId,
      errorReason: 'Failed',
    });
  window.fetch = realFetch;
  history.replaceState(history.state, '', window.location.pathname);
  vi.unstubAllGlobals();
  await cdp().send('Emulation.setEmulatedMedia', { features: [] });
  clearState();
  resetForgeCapabilities();
  expect(unstubbed, 'requests with no stubbed answer').toEqual([]);
  unstubbed = [];
});

const one = (selector: string, within: ParentNode = document) =>
  within.querySelector<HTMLElement>(selector) as HTMLElement;
const found = async (selector: () => Element | null | undefined) => {
  await expect.poll(selector, { timeout: 5000 }).toBeTruthy();
  return selector() as HTMLElement;
};

async function openRows() {
  await page.viewport(1280, 720);
  await render(PullRequests);
  await expect
    .poll(() => document.querySelectorAll('#pr-rows > .row').length, {
      timeout: 10_000,
    })
    .toBe(2);
  await document.fonts.ready;
}

const row = (author: string) =>
  [...document.querySelectorAll<HTMLElement>('#pr-rows > .row')].find((r) =>
    r.textContent?.includes(`Pull request by ${author}`),
  ) as HTMLElement;

// WCAG contrast of the element's edge against the first painted background
// behind it. 0 when there is no edge at all.
function edgeContrast(el: Element) {
  const channels = (css: string) => (css.match(/[\d.]+/g) ?? []).map(Number);
  const lum = (css: string) => {
    const [r, g, b] = channels(css)
      .slice(0, 3)
      .map((v) => {
        const c = v / 255;
        return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
      });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  let behind = el.parentElement;
  while (
    behind &&
    channels(getComputedStyle(behind).backgroundColor)[3] === 0
  ) {
    behind = behind.parentElement;
  }
  const style = getComputedStyle(el);
  if (!behind || Number.parseFloat(style.borderTopWidth) < 1) return 0;
  const [hi, lo] = [
    lum(style.borderTopColor),
    lum(getComputedStyle(behind).backgroundColor),
  ].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

// Retries until the stylesheet has painted the edge. 3:1 is the WCAG bar for a
// shape that has to be seen:
// https://www.w3.org/WAI/WCAG22/Understanding/non-text-contrast.html
const expectVisibleEdge = (target: () => Element | null) =>
  expect
    .poll(() => {
      const el = target();
      return el ? edgeContrast(el) : 0;
    })
    .toBeGreaterThanOrEqual(3);

const pickButton = (key: 'author' | 'repo') =>
  found(() => document.querySelector(`#shared-${key}-filter-button`));
const press = (el: Element) => userEvent.click(page.elementLocator(el));
const choice = (key: 'author' | 'repo', name: string) =>
  [
    ...document.querySelectorAll<HTMLElement>(
      `#shared-${key}-filter-panel .label-filter-option`,
    ),
  ].find((option) => option.textContent?.includes(name));

// Which pixels of a screenshot of the element show the picture (IMAGE's red):
// the middle of each side, then the top left corner. A box measurement can't
// tell, since a clipped image keeps its box.
async function picturePaint(target: Element, inset: number) {
  const data = await page.elementLocator(target).screenshot({ save: false });
  const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
  const bitmap = await createImageBitmap(
    new Blob([bytes], { type: 'image/png' }),
  );
  const context = new OffscreenCanvas(bitmap.width, bitmap.height).getContext(
    '2d',
  );
  if (!context) return null;
  context.drawImage(bitmap, 0, 0);
  const red = (x: number, y: number) => {
    const [r, g, b] = context.getImageData(x, y, 1, 1).data;
    return Math.abs(r - 192) < 45 && Math.abs(g - 57) < 45 && b < 90;
  };
  const mid = Math.floor(bitmap.width / 2);
  const end = bitmap.width - 1;
  return {
    width: bitmap.width,
    left: red(inset, mid),
    right: red(end - inset, mid),
    top: red(mid, inset),
    bottom: red(mid, end - inset),
    corner: red(0, 0),
  };
}

// An author's picture is 24px inside its own 1px ring (#6856), so it is sampled
// a step in from each side; a logo fills its 16px to the edge.
const PICTURE = {
  author: { size: 24, inset: 2 },
  repo: { size: 16, inset: 0 },
} as const;
const fullDisc = (key: keyof typeof PICTURE) => ({
  width: PICTURE[key].size,
  left: true,
  right: true,
  top: true,
  bottom: true,
  corner: false,
});

const size = (target: Element | null | undefined) => {
  const box = target?.getBoundingClientRect();
  return [box?.width, box?.height];
};

async function expectNoViolations() {
  const results = await axe.run(document.body, {
    runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'],
  });
  expect(results.violations.map((v) => v.id)).toEqual([]);
}

describe.each(['light', 'dark'] as const)(
  'Initial placeholder edge in %s mode (#5008)',
  (theme) => {
    beforeEach(async () => {
      await cdp().send('Emulation.setEmulatedMedia', {
        features: [
          { name: 'prefers-color-scheme', value: theme },
          { name: 'prefers-reduced-motion', value: 'reduce' },
        ],
      });
      expect(matchMedia('(prefers-color-scheme: dark)').matches).toBe(
        theme === 'dark',
      );
    });

    test('a row placeholder fills the picture box and its edge shows, hovered or not', async () => {
      await openRows();
      const picture = () => row('alice').querySelector('img.author-avatar');
      const placeholder = () =>
        row('carol').querySelector('.avatar-placeholder');
      await expect.poll(() => size(picture())).toEqual([24, 24]);
      await expect.poll(() => size(placeholder())).toEqual([24, 24]);
      await expectVisibleEdge(placeholder);
      await userEvent.hover(page.elementLocator(row('carol')));
      expect(row('carol').matches(':hover')).toBe(true);
      await expectVisibleEdge(placeholder);
      await expectNoViolations();
    });

    test('a comment placeholder in the details dialog has the same edge', async () => {
      await openRows();
      await press(
        [...row('alice').querySelectorAll('button')].find((b) =>
          /^#\d+ /.test(b.getAttribute('aria-label') ?? b.textContent ?? ''),
        ) as HTMLElement,
      );
      const dialog = await found(() => document.querySelector('dialog[open]'));
      const picture = () => dialog.querySelector('img.avatar');
      // The one with a picture draws its circle too, under the image (#5124).
      const placeholder = () =>
        dialog.querySelector('span.avatar:not(:has(img))');
      await expect.poll(() => size(picture())).toEqual([32, 32]);
      await expect.poll(() => size(placeholder())).toEqual([32, 32]);
      await expectVisibleEdge(placeholder);
      await expectNoViolations();
    });

    test('a filter choice with no picture has the same edge', async () => {
      await openRows();
      for (const [key, name] of [
        ['author', 'carol'],
        ['repo', 'acme/carol'],
      ] as const) {
        const button = await pickButton(key);
        await press(button);
        const picture = () => choice(key, name)?.querySelector('.pick-image');
        const side = PICTURE[key].size;
        await expect.poll(() => size(picture())).toEqual([side, side]);
        await expectVisibleEdge(() => picture() ?? null);
        await expectNoViolations();
        await press(button);
      }
    });

    test('a filter choice paints its picture over the whole of its placeholder (#5013)', async () => {
      await openRows();
      for (const [key, name] of [
        ['author', 'alice'],
        ['repo', 'acme/alice'],
      ] as const) {
        const button = await pickButton(key);
        await press(button);
        const picture = await found(() =>
          choice(key, name)?.querySelector('.pick-image'),
        );
        // Retries until the picture has loaded and painted. The corner stays
        // unpainted: the avatar is a disc and the logo keeps rounded corners.
        await expect
          .poll(() => picturePaint(picture, PICTURE[key].inset))
          .toEqual(fullDisc(key));
        await expectNoViolations();
        await press(button);
      }
    });

    test('a picture still loading keeps the placeholder edge', async () => {
      // Never answered, so the choice stays in its loading state.
      avatarAnswer = 'hold';
      await openRows();
      await press(await pickButton('author'));
      const picture = await found(() =>
        choice('author', 'alice')?.querySelector('.pick-image'),
      );
      await expect.poll(() => picture.querySelectorAll('img').length).toBe(1);
      expect(one('img', picture)).toHaveProperty('complete', false);
      await expectVisibleEdge(() => picture);
    });

    test('a picture that fails to load leaves the name where it was (#5013)', async () => {
      avatarAnswer = 'fail';
      await openRows();
      await press(await pickButton('author'));
      const failed = await found(() => choice('author', 'alice'));
      await expect.poll(() => failed.querySelectorAll('img').length).toBe(0);
      await expectVisibleEdge(() => one('.pick-image', failed));
      const nameX = (option: HTMLElement | undefined) =>
        option?.querySelector('.pick-name')?.getBoundingClientRect().x;
      expect(nameX(failed)).toBeGreaterThan(0);
      expect(nameX(failed)).toBe(nameX(choice('author', 'carol')));
    });

    test('a repository logo placeholder on Settings has the same edge', async () => {
      await page.viewport(1280, 720);
      history.replaceState(history.state, '', '#repositories');
      settleDashboardRead(answer() as never);
      await render(Settings);
      await document.fonts.ready;
      const placeholder = () =>
        [...document.querySelectorAll('#repositories-rows tr')]
          .find((tr) => tr.textContent?.includes('acme/carol'))
          ?.querySelector('.logo-placeholder') ?? null;
      await expect.poll(() => size(placeholder())).toEqual([16, 16]);
      await expectVisibleEdge(placeholder);
      await expectNoViolations();
    });
  },
);
