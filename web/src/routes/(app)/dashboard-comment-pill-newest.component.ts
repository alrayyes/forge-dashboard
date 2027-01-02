import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { cdp, page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import { detailsCache } from '#lib/data/details-cache.js';
import { resetForgeCapabilities } from '#lib/data/forges.js';
import { teachShippedForges } from '#lib/data/forges-fixture.js';
import { dialogAxe } from '#lib/dialogs/dialog-axe.js';
import {
  allowedActionsFor,
  kindFor,
  type StandInPR,
  statusFor,
} from '../../../../tests/allowed-actions-stand-in';
import { dashboardBody } from '../../../../tests/dashboard-body-helper';
import { pullRequestDetailsBody } from '../../../../tests/details-body-helper';
import generated from '../../../../tests/generated/forge-capabilities.json';
import Bots from './bots/+page.svelte';
import PullRequests from './pull-requests/+page.svelte';

// The row's comment pill opens the pull request dialog at the newest comment
// (#5002). No other way in jumps to a comment. The real Pull requests and Bots
// pages are mounted over a stand-in answer from /api/v1/dashboard and the
// details read.
// Moved whole from tests/comment-pill-newest.spec.ts (#5931): the pages only
// read, so the component proves the same things.

// Holds back the markdown renderer, so a test can have the details read answer
// before the thread it already holds is on screen.
const renderer = vi.hoisted(() => ({ gate: Promise.resolve() }));
vi.mock(import('#lib/ui/markdown.js'), async (original) => {
  const real = await original();
  return {
    ...real,
    renderMarkdown: async (...args: Parameters<typeof real.renderMarkdown>) => {
      await renderer.gate;
      return real.renderMarkdown(...args);
    },
  };
});

const ago = (minutes: number) =>
  new Date(Date.now() - minutes * 60_000).toISOString();

const noReactions = {
  thumbsUp: { count: 0, logins: [] },
  thumbsDown: { count: 0, logins: [] },
};

function body(text: string) {
  return {
    text,
    format: 'markdown',
    truncated: false,
    edited: false,
    reactions: noReactions,
  };
}

function comments(n: number) {
  return Array.from({ length: n }, (_, i) => ({
    ...body(`Comment number ${i + 1}.`),
    id: `c${i + 1}`,
    author: { login: 'alice', avatarUrl: '', url: '' },
    createdAt: ago(n - i),
    updatedAt: null,
  }));
}

function details(n: number, total = n, lineComments = 0) {
  return pullRequestDetailsBody({
    reviewCommentCount: lineComments,
    reviewCommentsTruncated: false,
    description: body('A description.\n\n'.repeat(20)),
    comments: comments(n),
    commentCount: total,
    commentsTruncated: total > n,
    releaseNotes: null,
  });
}

const LONG_TITLE =
  'Add structured logging to every handler, the aggregator and both forge clients so a failed refresh can be traced end to end';
const FIVE_LABELS = [
  'enhancement',
  'dependencies',
  'needs-review',
  'breaking-change',
  'documentation',
].map((name) => ({ name, color: '0e8a16' }));

const table = generated as { forges: Record<string, object> };

const realFetch = window.fetch;
let unstubbed: string[] = [];
let dashboard: () => unknown;
type Reply = { status?: number; json: unknown };
let detailsReply: () => Reply | Promise<Reply>;
let detailsAnswered = 0;

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

const bodies: Record<string, () => unknown> = {
  '/api/v1/dashboard': () => dashboard(),
  '/api/v1/status': () => ({ phase: 'ready', version: 'dev' }),
  '/api/v1/settings/filter-state': () => ({}),
};

function clearState() {
  for (const cookie of document.cookie.split(';')) {
    const name = cookie.split('=')[0].trim();
    // biome-ignore lint/suspicious/noDocumentCookie: clearing test state
    if (name) document.cookie = `${name}=; max-age=0; path=/`;
  }
  localStorage.clear();
  sessionStorage.clear();
  detailsCache.clear();
}

const media = (name?: string, value = '') =>
  cdp().send('Emulation.setEmulatedMedia', {
    features: name ? [{ name, value }] : [],
  });
const colorScheme = (value: string) => media('prefers-color-scheme', value);

const modal = () => document.querySelector('dialog[open]') as HTMLDialogElement;
// Closed or not: contrast runs on the copies `scan` took.
const axeFor = dialogAxe(() => modal() ?? one('dialog'));

beforeEach(async () => {
  clearState();
  teachShippedForges();
  renderer.gate = Promise.resolve();
  detailsAnswered = 0;
  // The live stream never connects: the page polls the read.
  vi.stubGlobal(
    'EventSource',
    class {
      addEventListener() {}
      removeEventListener() {}
      close() {}
    },
  );
  window.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = new URL(String(input), window.location.origin).pathname;
    if (path === '/api/v1/pull-requests/details') {
      const { status, json: body } = await detailsReply();
      detailsAnswered += 1;
      return json(body, status);
    }
    const body = bodies[path];
    if (body !== undefined) return json(body());
    unstubbed.push(`${init?.method ?? 'GET'} ${path}`);
    return json({ error: 'not stubbed' }, 404);
  }) as typeof fetch;
  await page.viewport(1280, 720);
});

afterEach(async () => {
  modal()?.close();
  axeFor.reset();
  window.fetch = realFetch;
  vi.unstubAllGlobals();
  await media();
  clearState();
  resetForgeCapabilities();
  expect(unstubbed, 'requests with no stubbed answer').toEqual([]);
  unstubbed = [];
});

let view = PullRequests;
let drawn: { unmount: () => unknown } | undefined;

// What a page load does: the dialog closed, nothing remembered, the page drawn
// afresh.
async function reload() {
  modal()?.close();
  await drawn?.unmount();
  detailsCache.clear();
  drawn = await render(view);
  await expect.poll(() => all('#pr-rows .row')).toHaveLength(1);
  // The last click's pointer can rest on the new row's time, whose tip covers
  // the pill.
  await page.elementLocator(document.body).hover({ position: { x: 1, y: 1 } });
}

// `polls` reads the board every second, and `touch` makes the next read say the
// pull request changed, which is what reloads an open dialog. The page is drawn
// with the one row.
async function draw(
  conversationComments = 12,
  {
    polls = false,
    crowded = false,
    forge = 'github' as 'github' | 'forgejo',
    bot = false,
  } = {},
) {
  let updatedAt = ago(5);
  dashboard = () => {
    const pr = {
      forge,
      repo: 'alrayyes/forge-dashboard',
      number: 42,
      title: crowded ? LONG_TITLE : 'Add structured logging',
      url: 'https://example.com/42',
      author: bot ? 'renovate' : 'ryankes',
      draft: false,
      ci: 'success',
      labels: crowded ? FIVE_LABELS : [],
      createdAt: ago(60),
      updatedAt,
      mergeStatus: crowded ? 'conflicting' : 'mergeable',
      behind: crowded,
      autoMergeEnabled: false,
      conversationComments,
    };
    // What the server adds to a pull request, as the e2e stand-in did.
    const raw: StandInPR = pr;
    return dashboardBody({
      generatedAt: new Date().toISOString(),
      ...(polls ? { readIntervalSeconds: 1 } : {}),
      forges: [
        {
          forge,
          reachable: true,
          repoCount: 1,
          capabilities: { ...table.forges[forge] },
        },
      ],
      pullRequests: [
        {
          ...pr,
          allowedActions: allowedActionsFor(raw),
          status: statusFor(raw),
          kind: bot ? 'dependency' : kindFor(raw),
        },
      ],
      issues: [],
    });
  };
  view = bot ? Bots : PullRequests;
  drawn = undefined;
  await reload();
  return {
    touch: () => {
      updatedAt = new Date().toISOString();
    },
  };
}

// Answers each read with what `answer` says then; `hold` keeps reads waiting
// until `release` is called.
function mockDetails(answer: () => Reply, { hold = false } = {}) {
  let release = () => {};
  const gate = hold
    ? new Promise<void>((resolve) => {
        release = resolve;
      })
    : Promise.resolve();
  detailsReply = async () => {
    await gate;
    return answer();
  };
  return { release: () => release() };
}

const all = (selector: string, root: ParentNode = document) => [
  ...root.querySelectorAll<HTMLElement>(selector),
];
const one = (selector: string, root: ParentNode = document) => {
  const found = root.querySelector<HTMLElement>(selector);
  if (!found) throw new Error(`nothing matches ${selector}`);
  return found;
};

const pill = () => one('#pr-rows .row .review-pill');
const title = () =>
  page
    .elementLocator(one('#pr-rows .row'))
    .getByRole('button', { name: /^#42 / });
const words = (element: Element) =>
  (element.textContent ?? '').replace(/\s+/g, ' ').trim();
// The innermost elements of the open dialog that hold these words.
const texts = (wanted: string | RegExp) => {
  const holds = (element: Element) =>
    typeof wanted === 'string'
      ? words(element).includes(wanted)
      : wanted.test(words(element));
  return modal()
    ? all('*', modal()).filter(
        (element) => holds(element) && ![...element.children].some(holds),
      )
    : [];
};
const text = (wanted: string) => {
  const [found] = texts(wanted);
  if (!found) throw new Error(`no text: ${wanted}`);
  return found;
};
const textCount = (wanted: string | RegExp) => () => texts(wanted).length;
const shown = (element: () => Element) =>
  expect
    .poll(() => element().checkVisibility({ visibilityProperty: true }))
    .toBe(true);
const named = (selector: string, name: string, root: ParentNode) => {
  const found = all(selector, root).find(
    (element) =>
      (element.getAttribute('aria-label') ?? words(element)).replace(
        /\s/g,
        '',
      ) === name.replace(/\s/g, ''),
  );
  if (!found) throw new Error(`no ${selector} named ${name}`);
  return found;
};
const button = (name: string) => named('button', name, modal());
const alertText = () => modal()?.querySelector('[role="alert"]')?.textContent;
const items = () => (modal() ? all('.details-comment', modal()) : []);
const newestItem = () => items().at(-1) as HTMLElement;
const click = (element: Element) => page.elementLocator(element).click();
const press = (key: string) => userEvent.keyboard(`{${key}}`);

// What scrolls the description: the one scroll area of the phone sheet (under
// 761px wide, or under 501px tall), else the body. Keep the cut in step with
// PullRequestDetailsDialog.svelte.
const scroller = () =>
  one(
    window.innerWidth <= 760 || window.innerHeight <= 500
      ? '.details-scroll'
      : '.details-body',
    modal(),
  );
const scrollTop = () => scroller().scrollTop;

// How much of the element is on screen, from 0 to 1.
const inViewport = (element: Element) =>
  new Promise<number>((resolve) => {
    const watch = new IntersectionObserver(([entry]) => {
      watch.disconnect();
      resolve(entry.isIntersecting ? entry.intersectionRatio : 0);
    });
    watch.observe(element);
  });
const expectInViewport = (element: () => Element, ratio = 0.001) =>
  expect.poll(() => inViewport(element())).toBeGreaterThanOrEqual(ratio);

// Two rendered frames: a handler that was going to change the DOM has done so.
const settle = () =>
  new Promise<void>((resolve) =>
    requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
  );

// Whether a click at the element's middle would reach it.
function reachable(element: Element) {
  element.scrollIntoView({ block: 'nearest' });
  // The first line of it: a link that wraps has a gap in its bounding box.
  const at = element.getClientRects()[0] as DOMRect;
  return element.contains(
    document.elementFromPoint(at.x + at.width / 2, at.y + at.height / 2),
  );
}

const heading = () => named('h2', 'Add structured logging', modal());

async function expectLandedOn(text: string) {
  await expect.poll(() => newestItem()?.textContent).toContain(text);
  await expect.poll(() => document.activeElement === newestItem()).toBe(true);
  await expectInViewport(newestItem, 1);
  // The header stays where it was: only the dialog's body scrolled.
  await expectInViewport(heading);
}

async function expectAtTop() {
  await settle();
  expect(scrollTop()).toBe(0);
  expect(all('.details-comment:focus', modal())).toHaveLength(0);
  expect(all('.details-comment[tabindex]', modal())).toHaveLength(0);
}

// Everything but contrast, on the open dialog; contrast comes after the test
// has closed it, with `axeFor.contrastClean()`.
const scan = async () => expect(await axeFor.clean()).toEqual([]);
const contrast = async () => {
  expect(await axeFor.contrastClean()).toEqual([]);
  axeFor.reset();
};
const closed = () =>
  expect.poll(() => document.querySelector('dialog[open]')).toBe(null);
const focused = (element: () => Element) =>
  expect.poll(() => document.activeElement === element()).toBe(true);

const lastLink = () => named('a', 'the last link', newestItem());

describe('the comment pill opens the dialog at the newest comment', () => {
  test('by mouse, in light and dark at 360, 390 and 1280px, with Escape back to the pill', async () => {
    await draw();
    mockDetails(() => ({ json: details(12) }));
    for (const scheme of ['light', 'dark'] as const) {
      for (const width of [360, 390, 1280]) {
        await colorScheme(scheme);
        await page.viewport(width, 800);
        await reload();

        await click(pill());

        await expectLandedOn('Comment number 12.');
        expect(getComputedStyle(newestItem()).outlineStyle).toBe('solid');
        await scan();
        await press('Escape');
        await closed();
        await focused(pill);
        await contrast();
      }
    }
  });

  // A bot's description is folded above the thread (#7284). The fold must not
  // take the landing off the newest comment, or cost the dialog an axe finding.
  test('lands on the newest comment under a folded bot description at 390, 768 and 1280px', async () => {
    await draw(12, { bot: true });
    mockDetails(() => ({ json: details(12) }));
    for (const width of [390, 768, 1280]) {
      await page.viewport(width, 800);
      await reload();

      await click(pill());

      await shown(() => text('Generated description'));
      expect(
        one('details.details-collapsed', modal()).hasAttribute('open'),
      ).toBe(false);
      await expectLandedOn('Comment number 12.');
      expect(scroller().scrollWidth).toBeLessThanOrEqual(
        scroller().clientWidth,
      );
      await scan();
      await press('Escape');
      await focused(pill);
      await contrast();
    }
  });

  test('by keyboard', async () => {
    await draw();
    mockDetails(() => ({ json: details(12) }));

    pill().focus();
    await press('Enter');

    await expectLandedOn('Comment number 12.');
    await press('Escape');
    await focused(pill);
  });

  test('lands on the newest listed comment of a cut-off thread, with the note in view', async () => {
    await draw(80);
    mockDetails(() => ({ json: details(50, 80) }));

    await click(pill());

    await expectLandedOn('Comment number 50.');
    await expectInViewport(() => text('Showing the first 50 of 80 comments.'));
  });

  test('jumps there at once under reduced motion', async () => {
    await media('prefers-reduced-motion', 'reduce');
    // Every position the dialog's body is ever scrolled to.
    const seen: number[] = [];
    const record = (event: Event) => {
      const el = event.target as Element;
      if (
        el.classList?.contains('details-body') ||
        el.classList?.contains('details-scroll')
      )
        seen.push(el.scrollTop);
    };
    document.addEventListener('scroll', record, true);
    await draw();
    mockDetails(() => ({ json: details(12) }));

    await click(pill());

    await expectLandedOn('Comment number 12.');
    await settle();
    const end = scrollTop();
    document.removeEventListener('scroll', record, true);
    expect(end).toBeGreaterThan(0);
    // An animated scroll passes through positions on the way.
    expect(new Set(seen)).toEqual(new Set([end]));
  });

  test('lands once comments that were still loading arrive', async () => {
    await draw();
    const reads = mockDetails(() => ({ json: details(12) }), {
      hold: true,
    });

    await click(pill());
    await expect.poll(textCount('Loading details')).toBe(1);
    reads.release();

    await expectLandedOn('Comment number 12.');
  });

  test('leaves a reader who moved on while the comments loaded where they are', async () => {
    await draw();
    const reads = mockDetails(() => ({ json: details(12) }), {
      hold: true,
    });

    await click(pill());
    const close = () => button('Close details');
    (close() as HTMLElement).focus();
    reads.release();

    await expect.poll(items).toHaveLength(12);
    await settle();
    await focused(close);
    expect(scrollTop()).toBe(0);
  });

  test('moves on to a comment that is newer than the remembered ones', async () => {
    await draw();
    let count = 11;
    mockDetails(() => ({ json: details(count) }));
    await title().click();
    await expect.poll(items).toHaveLength(11);
    await press('Escape');
    count = 12;

    await click(pill());

    await expect.poll(items).toHaveLength(12);
    await expectLandedOn('Comment number 12.');
  });

  test('stays at the top when the comments fail to load, and lands after a retry', async () => {
    await draw();
    let failing = true as boolean;
    mockDetails(() =>
      failing
        ? { status: 500, json: { error: 'the forge is unreachable' } }
        : { json: details(12) },
    );

    await click(pill());
    await expect.poll(alertText).toContain('the forge is unreachable');
    await scan();
    await press('Escape');
    await focused(pill);
    await contrast();

    await click(pill());
    await shown(() => one('[role="alert"]', modal()));
    failing = false;
    await click(button('Try again'));

    await expectLandedOn('Comment number 12.');
  });

  test('opens as usual when there is no comment to land on', async () => {
    await draw(3);
    mockDetails(() => ({ json: details(0) }));

    await click(pill());

    await shown(() => text('No comments.'));
    await expectAtTop();
    await scan();
    await press('Escape');
    await focused(pill);
    await contrast();
  });

  // The pill counts review comments on lines of code too, which the dialog
  // counts and links to rather than lists (#5011).
  for (const [forge, label] of [
    ['github', 'GitHub'],
    ['forgejo', 'Forgejo'],
  ] as const) {
    test(`says how many line comments there are on ${label} when there is no other comment`, async () => {
      await draw(0, { forge });
      mockDetails(() => ({ json: details(0, 0, 3) }));
      for (const scheme of ['light', 'dark'] as const) {
        for (const width of [360, 1280]) {
          {
            await colorScheme(scheme);
            await page.viewport(width, 800);
            await reload();

            await title().click();

            const note = () =>
              text("3 review comments on lines of code aren't shown here.");
            await shown(note);
            expect(texts('No comments.')).toHaveLength(0);
            expect(
              named(
                'a',
                `Read them on ${label} (opens in a new tab)`,
                note(),
              ).getAttribute('href'),
            ).toBe('https://example.com/42');
            await scan();
            await contrast();
          }
        }
      }
    });
  }

  test('says the list leaves line comments out when there are both kinds', async () => {
    await draw(2);
    mockDetails(() => ({ json: details(2, 2, 1) }));

    await title().click();

    await expect.poll(items).toHaveLength(2);
    const note = () =>
      text("1 review comment on a line of code isn't shown here.");
    await shown(note);
    await shown(() => one('a', note()));
    expect(words(one('a', note()))).toContain('Read it on GitHub');
    // Below the list it speaks of.
    const last = newestItem().getBoundingClientRect();
    const box = note().getBoundingClientRect();
    expect(box.y).toBeGreaterThan(last.y + last.height);
    await scan();
    await contrast();
  });

  test('says nothing about line comments when there are none', async () => {
    await draw(2);
    mockDetails(() => ({ json: details(2) }));

    await title().click();

    await expect.poll(items).toHaveLength(2);
    expect(texts(/lines? of code/)).toHaveLength(0);
  });

  test('stays put when a live update brings a newer comment after landing', async () => {
    const board = await draw(12, { polls: true });
    let count = 12;
    mockDetails(() => ({ json: details(count) }));
    await click(pill());
    await expectLandedOn('Comment number 12.');
    await settle();
    const top = scrollTop();

    count = 13;
    board.touch();

    await expect.poll(items).toHaveLength(13);
    await settle();
    await focused(() => items()[11]);
    expect(scrollTop()).toBe(top);
  });

  test('stays put when the reader scrolled away before a newer comment arrived', async () => {
    let count = 11;
    let gate = Promise.resolve();
    let release = () => {};
    // The answer is what the thread was when the read was made.
    detailsReply = async () => {
      const answer = details(count);
      await gate;
      return { json: answer };
    };
    await draw();
    await title().click();
    await expect.poll(items).toHaveLength(11);
    // The kept copy draws the thread before the live read answers, and only
    // the live read's answer is remembered for the next open. Closing earlier
    // leaves that read to be answered with the 12 comments below, and the
    // reopen then shows nothing until the gate is released. The note the live
    // render removes says the live read has landed. No lower layer sees this:
    // it is the order two real fetches and a dialog's render finish in.
    await expect
      .poll(() => all('[data-testid="details-kept"]', modal()))
      .toHaveLength(0);
    await press('Escape');
    count = 12;
    gate = new Promise<void>((resolve) => {
      release = resolve;
    });

    await click(pill());
    await expectLandedOn('Comment number 11.');
    scroller().scrollTop = 0;
    release();

    await expect.poll(items).toHaveLength(12);
    await settle();
    expect(scrollTop()).toBe(0);
    expect(document.activeElement).not.toBe(newestItem());
  });

  test('keeps the cut-off note in view under a comment taller than the dialog', async () => {
    await page.viewport(360, 700);
    await draw(80);
    const thread = details(50, 80);
    const tall = thread.comments.at(-1);
    if (tall)
      tall.text = `${'A long paragraph.\n\n'.repeat(60)}[the last link](https://example.com/last)`;
    mockDetails(() => ({ json: thread }));

    await click(pill());

    await focused(newestItem);
    const note = () => text('Showing the first 50 of 80 comments.');
    await expectInViewport(note, 1);
    // On top of the comment, not under it.
    expect(reachable(one('a', note()))).toBe(true);
    // The comment still starts at the top of the body.
    const offset =
      newestItem().getBoundingClientRect().y -
      scroller().getBoundingClientRect().y;
    expect(offset).toBeGreaterThanOrEqual(0);
    expect(offset).toBeLessThan(24);
    await scan();

    // A link in the comment, focused where the note was, is not under it.
    const link = lastLink();
    let box = link.parentElement as HTMLElement;
    while (box.scrollHeight <= box.clientHeight)
      box = box.parentElement as HTMLElement;
    box.scrollTop +=
      link.getBoundingClientRect().bottom -
      box.getBoundingClientRect().bottom +
      24;
    link.focus({ preventScroll: true });
    const at = link.getBoundingClientRect();
    const covered =
      document.elementFromPoint(at.x + 2, at.y + at.height / 2) !== link;
    expect(covered).toBe(false);
    await contrast();
  });

  // A short window, where the dialog itself can't fit what it holds.
  test('keeps the header in place in a short landscape window', async () => {
    await draw();
    mockDetails(() => ({ json: details(12) }));
    for (const [width, height] of [
      [844, 390],
      [740, 320],
      [480, 270],
    ] as const) {
      await page.viewport(width, height);
      await reload();

      await click(pill());

      await focused(newestItem);
      expect(modal().scrollTop).toBe(0);
      await expectInViewport(heading);
    }
  });

  // A long title, five labels and a conflicting branch: the header takes so
  // much of a small landscape window that the body starts near its bottom edge
  // (#5018).
  const smallLandscape = [
    [568, 320],
    [740, 320],
    [480, 270],
  ] as const;

  for (const [width, height] of smallLandscape) {
    test(`shows the newest comment under a tall header at ${width}x${height}`, async () => {
      await page.viewport(width, height);
      await draw(12, { crowded: true });
      mockDetails(() => ({ json: details(12) }));

      await click(pill());

      await focused(newestItem);
      await expectInViewport(newestItem, 1);
      await scan();
      await press('Escape');
      await focused(pill);
      await contrast();
    });

    test(`shows the cut-off note without covering a focused link at ${width}x${height}`, async () => {
      await page.viewport(width, height);
      await draw(80, { crowded: true });
      const thread = details(50, 80);
      const tall = thread.comments.at(-1);
      if (tall)
        tall.text = `${'A long paragraph.\n\n'.repeat(20)}[the last link](https://example.com/last)`;
      mockDetails(() => ({ json: thread }));

      await click(pill());

      await focused(newestItem);
      await expectInViewport(newestItem);
      const note = () => text('Showing the first 50 of 80 comments.');
      // Not 1: the dialog's fractional position can clip under half a pixel.
      await expectInViewport(note, 0.95);
      expect(reachable(one('a', note()))).toBe(true);
      await scan();

      const link = lastLink();
      link.focus();
      await expectInViewport(lastLink, 1);
      const at = link.getBoundingClientRect();
      const covered =
        document.elementFromPoint(at.x + 2, at.y + at.height / 2) !== link;
      expect(covered).toBe(false);
      // Off its pinned place, the note is still there to scroll to.
      note().scrollIntoView({ block: 'nearest' });
      await expectInViewport(note, 0.95);
      await contrast();
    });
  }

  test('leaves a reader who scrolled the dialog while the comments loaded where they are', async () => {
    await page.viewport(568, 320);
    await draw(12, { crowded: true });
    const reads = mockDetails(() => ({ json: details(12) }), {
      hold: true,
    });
    await click(pill());
    await expect.poll(textCount('Loading details')).toBe(1);
    modal().scrollTop = 20;
    const top = modal().scrollTop;

    reads.release();

    await expect.poll(items).toHaveLength(12);
    await settle();
    expect(modal().scrollTop).toBe(top);
    expect(scrollTop()).toBe(0);
  });

  test('does not jump later when a live update succeeds after a failed first read', async () => {
    const board = await draw(12, { polls: true });
    let failing = true as boolean;
    mockDetails(() =>
      failing
        ? { status: 500, json: { error: 'the forge is unreachable' } }
        : { json: details(12) },
    );
    await click(pill());
    await shown(() => one('[role="alert"]', modal()));

    failing = false;
    board.touch();

    await expect.poll(items).toHaveLength(12);
    await expectAtTop();
  });

  test('lands on a prefetched comment when the read for this open fails', async () => {
    await draw();
    let failing = false as boolean;
    mockDetails(() =>
      failing
        ? { status: 500, json: { error: 'the forge is unreachable' } }
        : { json: details(12) },
    );
    await title().hover();
    await expect.poll(() => detailsAnswered).toBe(1);
    await expect.poll(() => detailsCache.size()).toBe(1);
    failing = true;
    // Holds the markdown renderer until the read has failed, so the failure is
    // in before the prefetched answer is on screen.
    let show = () => {};
    renderer.gate = new Promise<void>((resolve) => {
      show = resolve;
    });

    await click(pill());
    await expect.poll(() => detailsAnswered).toBe(2);
    await settle();
    show();

    await shown(() => text('may be out of date'));
    await expectLandedOn('Comment number 12.');
  });

  test('lands again after the reader scrolled away and closed', async () => {
    await draw();
    mockDetails(() => ({ json: details(12) }));
    await title().click();
    await expect.poll(items).toHaveLength(12);
    items()[5].scrollIntoView({ block: 'nearest' });
    await press('Escape');

    await click(pill());

    await expectLandedOn('Comment number 12.');
  });

  test('is the only way in that scrolls: the title opens at the top, even after the pill', async () => {
    await draw();
    mockDetails(() => ({ json: details(12) }));
    await click(pill());
    await expectLandedOn('Comment number 12.');
    await press('Escape');

    await title().click();

    await expect.poll(items).toHaveLength(12);
    await expectAtTop();
  });
});
