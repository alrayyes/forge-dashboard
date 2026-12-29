import axe from 'axe-core';
import { tick } from 'svelte';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { cdp, page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import Changelog from '../routes/(app)/changelog/+page.svelte';

// How the release history page draws its notes (#813, #5353, #6168). The page
// only reads /changelog.json, so a stand-in answer proves these. The session
// gate, the built file and the lazy renderer chunk stay in
// tests/changelog.spec.ts.
// Moved from that spec (#5931).

// Stands in for the renderer chunk: it can fail, hang or arrive late.
const renderer = vi.hoisted(() => ({
  before: (): Promise<void> => Promise.resolve(),
}));
vi.mock(import('./markdown.js'), async (original) => {
  const real = await original();
  return {
    ...real,
    renderMarkdown: async (...args: Parameters<typeof real.renderMarkdown>) => {
      await renderer.before();
      return real.renderMarkdown(...args);
    },
  };
});

// Going to sign-in would navigate the test's own frame away.
const signIn = vi.hoisted(() => ({ goToSignIn: vi.fn() }));
vi.mock(import('./data/sign-in.js'), async (original) => ({
  ...(await original()),
  goToSignIn: signIn.goToSignIn,
}));

let unstubbed: string[] = [];
let changelog: () => Response;
let older: () => Response;

const release = (version: string, notes: string) => ({
  version,
  date: '2026-10-05',
  url: 'https://example.com',
  notes,
});

function serve(...releases: ReturnType<typeof release>[]) {
  changelog = () =>
    new Response(JSON.stringify({ releases }), {
      headers: { 'Content-Type': 'application/json' },
    });
}
const serveNotes = (notes: string) => serve(release('9.9.9', notes));

beforeEach(async () => {
  renderer.before = () => Promise.resolve();
  unstubbed = [];
  vi.spyOn(window, 'fetch').mockImplementation(async (input) => {
    if (String(input) === '/changelog.json') return changelog();
    if (String(input) === '/changelog-older.json') return older();
    // Asked once references are links. A failure draws them plain.
    if (String(input) === '/api/v1/references/states')
      return new Response('{}', { status: 500 });
    unstubbed.push(String(input));
    return new Response('{}', { status: 500 });
  });
  await page.viewport(1280, 800);
});

afterEach(async () => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  await emulate('light');
  expect(unstubbed).toEqual([]);
});

const emulate = (scheme: 'light' | 'dark') =>
  cdp().send('Emulation.setEmulatedMedia', {
    features: [{ name: 'prefers-color-scheme', value: scheme }],
  });

const all = (selector: string) => [
  ...document.querySelectorAll<HTMLElement>(selector),
];
const one = (selector: string) => {
  const found = document.querySelector<HTMLElement>(selector);
  if (!found) throw new Error(`nothing matches ${selector}`);
  return found;
};
const text = (selector: string) => one(selector).textContent ?? '';
const css = (selector: string, property: string) =>
  getComputedStyle(one(selector)).getPropertyValue(property);
const frame = () => new Promise((r) => requestAnimationFrame(r));

// Waits on frames, so it also works while the timers are faked.
async function until(condition: () => boolean) {
  for (let i = 0; i < 300; i++) {
    if (condition()) return;
    await frame();
  }
  throw new Error('condition not met in 300 frames');
}

// The page sits in the layout's <main>.
async function open() {
  const main = document.body.appendChild(document.createElement('main'));
  await render(Changelog, { target: main });
}
const openRendered = async () => {
  await open();
  await expect.poll(() => all('.release').length).toBeGreaterThan(0);
  await expect.poll(() => all('.plain-notes').length).toBe(0);
};
afterEach(() => {
  for (const main of all('body > main')) main.remove();
});

async function violations() {
  const results = await axe.run(one('main'), {
    runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'],
  });
  return results.violations.map((v) => v.id);
}

const fitsTheWidth = () =>
  expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(
    document.documentElement.clientWidth,
  );

for (const width of [360, 390, 1280]) {
  test(`reference links have no axe violations at ${width}px`, async () => {
    await page.viewport(width, 800);
    serveNotes(
      '### Bug Fixes\n* fix it ([#12](https://github.com/o/r/issues/12))',
    );
    await openRendered();
    expect(all('.release-notes a').length).toBeGreaterThan(0);
    expect(await violations()).toEqual([]);
  });
}

// The newest releases may have no github.com address, so the file names an
// older one that does. Without any, a reference has nothing to point at.
for (const { name, extra, links } of [
  {
    name: 'link when only an older release names the project',
    extra: {
      projectRelease: 'https://github.com/o/r/releases/tag/v1.0.0',
    },
    links: ['https://github.com/o/r/issues/123'],
  },
  {
    name: 'stay plain text when no release names the project',
    extra: {},
    links: [],
  },
]) {
  test(`number references ${name}`, async () => {
    const releases = [release('9.9.9', '### Bug Fixes\n* fix it, see #123')];
    changelog = () =>
      new Response(JSON.stringify({ releases, ...extra }), {
        headers: { 'Content-Type': 'application/json' },
      });
    await openRendered();
    expect(text('.release-notes')).toContain('#123');
    expect(all('.release-notes a').map((a) => a.getAttribute('href'))).toEqual(
      links,
    );
  });
}

// #6168: notes in plain words. The unit tests pin the rewriting; this proves
// the page wires it in.
for (const width of [390, 1280]) {
  test(`release notes read in plain words at ${width}px`, async () => {
    await page.viewport(width, 800);
    const sha = 'a'.repeat(40);
    serveNotes(
      [
        '### Features',
        `* **web:** put Update beside it ([#12](https://github.com/o/r/issues/12)) ([aaaaaaa](https://github.com/o/r/commit/${sha}))`,
        '### Miscellaneous Chores',
        '* **deps:** bump a ([#1](https://github.com/o/r/issues/1))',
        '* **deps-dev:** bump b ([#2](https://github.com/o/r/issues/2))',
      ].join('\n'),
    );
    await openRendered();
    expect(text('.release-notes .scope-chip')).toBe('Web app');
    expect(text('.release-notes')).toContain('2 dependency updates');
    expect(all('.release-notes a[href*="/commit/"]')).toHaveLength(0);
    expect(text('.release-head h2 a .sr-only')).toMatch(
      /opens on the forge in a new tab/,
    );
    fitsTheWidth();
    for (const scheme of ['light', 'dark'] as const) {
      await emulate(scheme);
      expect(await violations(), scheme).toEqual([]);
    }
  });
}

// Only the releases first shown are read on opening; the older ones are
// read once, when asked for (#8706).
const history = (from: number, to: number) =>
  Array.from({ length: from - to + 1 }, (_, i) =>
    release(`${from - i}.0.0`, '* a note'),
  );

function serveHistory(olderFile: () => Response) {
  changelog = () =>
    new Response(JSON.stringify({ releases: history(25, 6), total: 25 }));
  older = olderFile;
}

const moreReleases = () => page.getByRole('button', { name: /older releases/ });

test('the older releases are read only when asked for', async () => {
  let reads = 0;
  serveHistory(() => {
    reads++;
    return new Response(JSON.stringify({ releases: history(5, 1) }));
  });
  await openRendered();
  expect(all('.release')).toHaveLength(20);
  await expect
    .element(moreReleases())
    .toHaveTextContent('Show 5 older releases (5 more)');
  expect(reads).toBe(0);

  await moreReleases().click();
  await expect.poll(() => all('.release').length).toBe(25);
  await expect.element(moreReleases()).not.toBeInTheDocument();
  expect(reads).toBe(1);
});

test('a quick read of the older releases never says it is loading', async () => {
  serveHistory(() => new Promise<Response>(() => {}) as unknown as Response);
  await openRendered();
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  const button = moreReleases().element() as HTMLButtonElement;
  const label = button.textContent?.trim();
  button.click();
  await tick();
  // Locked at once, so a second press reads nothing twice.
  expect(button.getAttribute('aria-disabled')).toBe('true');
  await vi.advanceTimersByTimeAsync(199);
  await tick();
  expect(button.textContent?.trim()).toBe(label);
  expect(button.getAttribute('aria-busy')).not.toBe('true');
  expect(
    all('[role="status"]').map((s) => s.textContent?.trim()),
  ).not.toContain('Loading older releases…');
});

test('the button says the older releases are being read', async () => {
  serveHistory(() => new Promise<Response>(() => {}) as unknown as Response);
  await openRendered();
  await moreReleases().click();

  // The name still says what the button is for, so it stays found by it.
  await expect
    .element(page.getByRole('button', { name: 'Loading older releases…' }))
    .toHaveAttribute('aria-busy', 'true');
  expect(all('[role="status"]').map((s) => s.textContent?.trim())).toContain(
    'Loading older releases…',
  );
  expect(all('.release')).toHaveLength(20);
  expect(await violations()).toEqual([]);
});

test('an ended session on reading the older releases goes to sign-in', async () => {
  signIn.goToSignIn.mockClear();
  serveHistory(() =>
    Object.defineProperties(new Response('<html>'), {
      redirected: { value: true },
      url: { value: `${location.origin}/login.html` },
    }),
  );
  await openRendered();
  await moreReleases().click();
  await expect.poll(() => signIn.goToSignIn.mock.calls.length).toBe(1);
  await tick();
  expect(document.querySelector('.older-failed')).toBeNull();
});

test('a failed read of the older releases says so and can be retried', async () => {
  let fail = true;
  serveHistory(() =>
    fail
      ? new Response('', { status: 500 })
      : new Response(JSON.stringify({ releases: history(5, 1) })),
  );
  await openRendered();

  await moreReleases().click();
  await expect
    .element(page.getByRole('alert'))
    .toHaveTextContent('Could not load older releases.');
  expect(all('.release')).toHaveLength(20);
  expect(await violations()).toEqual([]);

  fail = false;
  await moreReleases().click();
  await expect.poll(() => all('.release').length).toBe(25);
  await expect.element(page.getByRole('alert')).not.toBeInTheDocument();
});

// The card shows its text from the first paint, so the Markdown swap of a
// short note does not push the cards below it.
test('the notes swap to Markdown without moving the card below', async () => {
  let arrive: () => void = () => {};
  const held = new Promise<void>((r) => {
    arrive = r;
  });
  renderer.before = () => held;
  const notes = '### Features\n* **web:** a note';
  serve(release('9.9.9', notes), release('9.9.8', notes));
  await open();
  // Past the page's bounded wait, the cards show as text.
  await expect
    .poll(() => all('.plain-notes').length, { timeout: 5000 })
    .toBe(2);

  const second = () => all('.release')[1].getBoundingClientRect().y;
  const before = second();
  expect(before).toBeGreaterThan(0);
  arrive();
  await expect.poll(() => all('.plain-notes').length).toBe(0);
  expect(text('.release-notes .scope-chip')).toBe('Web app');
  expect(Math.abs(second() - before)).toBeLessThan(12);
});

const bullet = (n: number) =>
  `* **web:** change number ${n} to the \`thing\` so a long enough line wraps ([#${n}](https://example.com/${n})) ([6bf88c${n}](https://example.com/c${n}))`;

// A real release is several sections of bullets with scopes and reference
// links. This pins that the notes are readable before the swap and complete
// after it.
test('a multi-section release reads as text first and renders in full after the swap', async () => {
  let arrive: () => void = () => {};
  const held = new Promise<void>((r) => {
    arrive = r;
  });
  renderer.before = () => held;
  serveNotes(
    [
      '### Features',
      ...[1, 2, 3, 4].map(bullet),
      '',
      '### Bug Fixes',
      ...[5, 6, 7].map(bullet),
      '',
      '### Performance Improvements',
      bullet(8),
    ].join('\n'),
  );
  await open();
  await expect
    .poll(() => document.querySelector('.plain-notes')?.textContent, {
      timeout: 5000,
    })
    .toContain('change number 8');
  arrive();
  await expect.poll(() => all('.release-notes li').length).toBe(8);
  expect(all('.release-notes h3').map((h) => h.textContent?.trim())).toEqual([
    'Features',
    'Bug Fixes',
    'Performance Improvements',
  ]);
  expect(all('.plain-notes')).toHaveLength(0);
});

// The page waits a short while for the renderer before showing cards, so a
// chunk that arrives in time never shows its raw text, and nothing moves.
for (const [label, width, height] of [
  ['desktop', 1280, 800],
  ['phone', 375, 700],
] as const) {
  test(`the card below a realistic note does not move when the notes render at ${label} width`, async () => {
    await page.viewport(width, height);
    const notes = [
      '### Features',
      ...[1, 2, 3, 4].map(bullet),
      '',
      '### Bug Fixes',
      ...[5, 6, 7].map(bullet),
    ].join('\n');
    serve(release('9.9.9', notes), release('9.9.8', notes));
    renderer.before = () => new Promise((r) => setTimeout(r, 400));

    const ys: number[] = [];
    let sampling = true;
    const sample = () => {
      const card = all('.release')[1];
      if (card) ys.push(card.getBoundingClientRect().y + window.scrollY);
      if (sampling) requestAnimationFrame(sample);
    };
    requestAnimationFrame(sample);

    await openRendered();
    expect(all('.release-notes li').length).toBeGreaterThan(0);
    // Two frames after the notes are in, so a late move would be sampled.
    await frame();
    await frame();
    sampling = false;
    expect(ys.length).toBeGreaterThan(0);
    expect(Math.max(...ys) - Math.min(...ys)).toBeLessThanOrEqual(8);
  });
}

// A renderer that never arrives, with the clock faked. Returns once the page
// has asked for it, which is when its wait starts.
async function openWithFakeClock(chunk: () => Promise<void>) {
  let asked: () => void = () => {};
  const chunkAsked = new Promise<void>((r) => {
    asked = r;
  });
  renderer.before = () => {
    asked();
    return chunk();
  };
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  await open();
  await chunkAsked;
}

test('a renderer chunk that never arrives shows the plain notes after 1500ms', async () => {
  serveNotes('### Features\n* **web:** a held note');
  await openWithFakeClock(() => new Promise(() => {}));
  await vi.advanceTimersByTimeAsync(1400);
  await tick();
  expect(all('.release')).toHaveLength(0);
  await vi.advanceTimersByTimeAsync(200);
  await tick();
  expect(text('.plain-notes')).toContain('a held note');
});

// A chunk that fails fast needs no wait: the page can tell it from a render.
// The clock never moves here.
test('a renderer chunk that fails shows the plain notes without waiting', async () => {
  serveNotes('### Features\n* **web:** a failed note');
  await openWithFakeClock(() => Promise.reject(new Error('no chunk')));
  await until(() => all('.plain-notes').length === 1);
  expect(text('.plain-notes')).toContain('a failed note');
});

// #5353: a heading in the notes can't add an h2 beside the release title.
test('headings in the notes stay below the release title', async () => {
  serveNotes(
    '## Upgrading\n\n### Features\n* a\n\n* **BREAKING:** x\n\n## Nested\n\n* kept',
  );
  await openRendered();
  expect(all('.release h2')).toHaveLength(1);
  expect(text('.release-notes')).toContain('Nested');
  expect(
    all('.release-notes h3').filter((h) =>
      h.textContent?.includes('Upgrading'),
    ),
  ).toHaveLength(1);
  expect(text('.release-notes')).toContain('kept');
});

// #5353: one huge release can't blow the element budget.
test('one release with hundreds of entries stays small until asked', async () => {
  serveNotes(Array.from({ length: 400 }, (_, i) => `* entry ${i}`).join('\n'));
  await openRendered();
  expect(all('main *').length).toBeLessThan(1500);
  await expect.poll(() => all('.release-notes li').length).toBe(100);
  await page.getByRole('button', { name: /300 more entries/i }).click();
  await expect.poll(() => all('.release-notes li').length).toBe(400);
  await expect.poll(() => document.activeElement).toBe(one('.release-notes'));
  expect(all('.plain-notes')).toHaveLength(0);
});

// A long URL in plain text has no break point. It wraps inside the card at
// phone width instead of pushing the page sideways.
test('a long unbroken URL in the plain notes wraps at phone width', async () => {
  await page.viewport(390, 844);
  const url = `https://example.com/${'a'.repeat(70)}`;
  serveNotes(`* see ${url}`);
  renderer.before = () => Promise.reject(new Error('no chunk'));
  await open();
  await expect.poll(() => all('.plain-notes').length).toBe(1);
  expect(text('.plain-notes')).toContain(url);
  fitsTheWidth();
  // Nothing clips the text either.
  expect(one('.plain-notes').scrollWidth).toBeLessThanOrEqual(
    one('.plain-notes').clientWidth,
  );
});

// Rendered Markdown has its own wrapping rule: a long link label is not plain
// text and must not widen the card either.
test('a long unbroken URL in rendered notes wraps at phone width', async () => {
  await page.viewport(390, 844);
  const url = `https://example.com/${'a'.repeat(70)}`;
  serveNotes(`* see [${url}](${url}) and \`${'b'.repeat(70)}\``);
  await openRendered();
  expect(text('.release-notes a')).toContain(url);
  fitsTheWidth();
  expect(one('.release').getBoundingClientRect().width).toBeLessThanOrEqual(
    390,
  );
  expect(one('.release-notes').scrollWidth).toBeLessThanOrEqual(
    one('.release-notes').clientWidth,
  );
});

for (const scheme of ['light', 'dark'] as const) {
  test(`ordered lists, code blocks and quotes are styled and pass axe in ${scheme}`, async () => {
    await emulate(scheme);
    serveNotes(
      [
        '1. first',
        '2. second',
        '',
        '```',
        `const wide = '${'x'.repeat(200)}';`,
        '```',
        '',
        '> quoted note',
      ].join('\n'),
    );
    await openRendered();
    expect(all('.release-notes ol li')).toHaveLength(2);
    await expect
      .poll(() => css('.release-notes ol', 'padding-left'))
      .toBe('20px');
    expect(css('.release-notes pre', 'margin-bottom')).toBe('8px');
    expect(css('.release-notes blockquote', 'margin-bottom')).toBe('8px');
    // Colours come from tokens, so they differ from the card's own.
    expect(css('.release-notes pre', 'background-color')).not.toBe(
      css('.release', 'background-color'),
    );
    expect(css('.release-notes pre', 'border-top-width')).toBe('1px');
    expect(css('.release-notes blockquote', 'border-left-width')).toBe('3px');
    expect(css('.release-notes blockquote', 'color')).not.toBe(
      css('.release-notes li', 'color'),
    );
    // A scrolling code block takes keyboard focus, so it can be read.
    await expect
      .poll(() => one('.release-notes pre').getAttribute('tabindex'))
      .toBe('0');
    expect(await violations()).toEqual([]);
  });
}

test('a missing changelog file says so plainly and falls back to nothing', async () => {
  changelog = () => new Response(null, { status: 404 });
  await open();
  await expect
    .poll(() => document.querySelector('#status.error')?.textContent)
    .toContain('Could not load the changelog');
  expect(all('.release')).toHaveLength(0);
});
