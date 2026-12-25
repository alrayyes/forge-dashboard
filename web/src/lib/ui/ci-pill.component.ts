import axe from 'axe-core';
import { mount, tick, unmount } from 'svelte';
import { SvelteMap } from 'svelte/reactivity';
import { afterEach, expect, test } from 'vitest';
import { cdp, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import CheckGlyphs from './CheckGlyphs.svelte';
import CiPill from './CiPill.svelte';
import { ciPillModel } from './ci-pill-model.js';
import { createDrawnParts, createHeaderParts } from './drawn-parts.js';

// The CI pill's markup. Its words and classes are the model's, tested in
// ci-pill-model.test.ts.

const counts = { passed: 8, running: 0, waiting: 0, failed: 3 };
const failed = () =>
  ciPillModel({ cls: 'failure', glyph: 'failure', word: 'Failed', counts });
const failing = () =>
  ciPillModel({
    cls: 'failure',
    glyph: 'failure',
    word: 'Failed',
    counts: { passed: 10, running: 3, waiting: 28, failed: 3 },
  });
const running = (done = 12) =>
  ciPillModel({
    cls: 'pending',
    glyph: 'running',
    word: 'Running',
    counts: { passed: done, running: 2, waiting: 30, failed: 0 },
  });
const passed = () =>
  ciPillModel({
    cls: 'success',
    glyph: 'success',
    word: 'Passed',
    counts: { passed: 44, running: 0, waiting: 0, failed: 0 },
  });

const parts = createDrawnParts();
afterEach(() => {
  parts.destroy();
  document.body.replaceChildren();
});

function draw(props: Parameters<typeof parts.drawCi>[1]): HTMLElement {
  const el = document.createElement('div');
  document.body.appendChild(el);
  parts.drawCi(el, props);
  expect(el.children).toHaveLength(1);
  return el.firstElementChild as HTMLElement;
}

const one = (root: Element, selector: string) => {
  const found = root.querySelector(selector);
  if (!found) throw new Error(`no ${selector}`);
  return found;
};
const glyphNames = (root: Element) =>
  [...root.querySelectorAll('svg')].map((s) => s.getAttribute('data-glyph'));

const sr = (pill: Element) =>
  [...pill.querySelectorAll('.sr-only')].map((e) => e.textContent);
const words = (pill: Element) =>
  [...pill.querySelectorAll('.ci-word')].map(
    (e) => e.textContent || e.getAttribute('data-word'),
  );

test('a badge is one track with a fill, a word twice and its own hidden line', () => {
  const pill = draw({ model: running() });

  expect(pill.tagName).toBe('SPAN');
  // Specs pin class strings whole, so no scoping class may join them.
  expect(pill.getAttribute('class')).toBe(running().classes);
  expect(pill.style.getPropertyValue('--fill')).toBe('27.3%');
  expect(one(pill, '.ci-track .ci-fill').getAttribute('aria-hidden')).toBe(
    'true',
  );
  // The second copy is the ink on the fill, for the eye only: drawn by the
  // style from an attribute, so the pill's text holds the word once.
  expect(words(pill)).toEqual(['Running', 'Running']);
  expect(one(pill, '.ci-label-over .ci-word').textContent).toBe('');
  expect(one(pill, '.ci-label-over').getAttribute('aria-hidden')).toBe('true');
  expect(one(pill, '.ci-label').hasAttribute('aria-hidden')).toBe(false);
  expect(sr(pill)).toEqual(['12 of 44 checks done']);
  expect(pill.hasAttribute('aria-label')).toBe(false);
  expect(pill.hasAttribute('aria-describedby')).toBe(false);
  expect(pill.hasAttribute('title')).toBe(false);
});

test('the count sits inside the track, after the word, on both copies of the label', () => {
  const pill = draw({ model: running() });

  expect(pill.querySelectorAll('.ci-track .ci-label .ci-count')).toHaveLength(
    2,
  );
  expect(pill.querySelectorAll(':scope > .ci-count')).toHaveLength(0);
  expect(one(pill, '.ci-label-over .ci-count').textContent).toBe('');
  expect(one(pill, '.ci-label-over .ci-count').getAttribute('data-count')).toBe(
    '12/44',
  );
  const word = one(pill, '.ci-label .ci-word');
  const count = one(pill, '.ci-label .ci-count');
  expect(
    word.compareDocumentPosition(count) & Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy();
});

test('the count is hidden from a screen reader and empty when there is none', () => {
  const going = one(draw({ model: running() }), '.ci-count');
  const done = one(draw({ model: passed() }), '.ci-count');

  expect(going.textContent).toBe('12/44');
  expect(going.getAttribute('aria-hidden')).toBe('true');
  expect(done.textContent).toBe('');
});

test('a pill with no counts draws no fill', () => {
  const pill = draw({
    model: ciPillModel({ cls: 'none', glyph: '', word: 'No checks' }),
  });

  expect(pill.style.getPropertyValue('--fill')).toBe('');
  expect(pill.querySelector('.dot')).not.toBeNull();
});

test('announce false leaves the badge without the hidden line', () => {
  expect(
    draw({ model: running(), announce: false }).querySelector('.sr-only'),
  ).toBeNull();
});

test('a button is named by its content and described by Open pipeline', () => {
  const opened: HTMLElement[] = [];
  const pill = draw({
    model: running(),
    id: 'p-1',
    onopen: (button) => opened.push(button),
  }) as HTMLButtonElement;
  const note = one(pill, '[hidden]');

  expect(pill.tagName).toBe('BUTTON');
  expect(pill.type).toBe('button');
  expect(pill.id).toBe('p-1');
  expect(pill.hasAttribute('aria-label')).toBe(false);
  expect(note.textContent).toBe('Open pipeline');
  expect(pill.getAttribute('aria-describedby')).toBe(note.id);
  expect(sr(pill)).toEqual(['12 of 44 checks done']);
  // The visible word leads the name (WCAG 2.5.3).
  expect(one(pill, '.ci-label .ci-word').textContent?.trim()).toBe('Running');
  // Listening in the turn it is drawn.
  pill.click();
  expect(opened).toEqual([pill]);
});

test('a button shows no tooltip of its own on hover or focus', () => {
  const pill = draw({ model: running(), onopen: () => {} });

  pill.dispatchEvent(
    new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }),
  );

  expect(document.querySelector('#ci-pill-tip')).toBeNull();
  expect(pill.hasAttribute('title')).toBe(false);
});

test('a badge never takes the id', () => {
  expect(draw({ model: failed(), id: 'p-1' }).id).toBe('');
});

// The board draws rows in the middle of applying a read. Flushing there runs
// every update that is waiting, and an error in any of them stops the rows.
test('drawing a pill runs no update that is waiting elsewhere', async () => {
  const box = new SvelteMap([['model', failed()]]);
  const target = document.createElement('div');
  const other = mount(CiPill, {
    target,
    props: {
      get model() {
        return box.get('model') ?? failed();
      },
    },
  });
  box.set('model', passed());

  draw({ model: passed() });

  expect(target.textContent).toContain('Failed');
  await tick();
  expect(target.textContent).toContain('Passed');
  expect(target.textContent).not.toContain('Failed');
  await unmount(other);
});

test('a plain pill draws its glyph and word, or a dot when it has none', () => {
  const plain = draw({ model: passed() });
  const bare = draw({
    model: ciPillModel({ cls: 'none', glyph: '', word: 'No checks' }),
  });

  expect(one(plain, '.ci-label').firstElementChild?.tagName).toBe('svg');
  expect(one(plain, '.ci-label').textContent).toBe('Passed');
  expect(one(bare, '.ci-label').firstElementChild?.getAttribute('class')).toBe(
    'dot',
  );
  expect(one(bare, '.ci-label').textContent).toBe('No checks');
});

const icons = (pill: Element) =>
  [...pill.querySelectorAll('.ci-label')].map(glyphNames);

test('a failing pill draws one icon, hidden from a screen reader, with no second spinner', () => {
  const pill = draw({ model: failing() });

  expect(icons(pill)).toEqual([['failing'], ['failing']]);
  expect(one(pill, '.ci-label svg').getAttribute('aria-hidden')).toBe('true');
});

test('a finished failure draws the still cross', () => {
  expect(icons(draw({ model: failed() }))).toEqual([['cross'], ['cross']]);
});

test('a failing pill that finishes changes its icon without being redrawn', async () => {
  const screen = await render(CiPill, { model: failing(), onopen: () => {} });
  const pill = one(screen.container, '.ci-pill');
  const label = one(pill, '.ci-label');

  await screen.rerender({ model: failed() });

  expect(one(screen.container, '.ci-pill')).toBe(pill);
  expect(one(pill, '.ci-label')).toBe(label);
  expect(icons(pill)).toEqual([['cross'], ['cross']]);
});

const media = (name: string, value: string) =>
  cdp().send('Emulation.setEmulatedMedia', { features: [{ name, value }] });

test.each([
  ['light', 'none'],
  ['dark', 'none'],
  ['light', 'active'],
])(
  'axe finds nothing on the failing pill, %s, forced colours %s',
  async (theme, forced) => {
    document.documentElement.setAttribute('data-theme', theme);
    await media('forced-colors', forced);
    try {
      const host = document.createElement('main');
      document.body.appendChild(host);
      parts.drawCi(host, { model: failing(), onopen: () => {} });

      const results = await axe.run(host, {
        runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'],
      });

      expect(results.violations).toEqual([]);
    } finally {
      document.documentElement.removeAttribute('data-theme');
      await media('forced-colors', 'none');
    }
  },
);

test('an unknown check does not break the pill', () => {
  const pill = draw({
    model: ciPillModel({
      cls: 'pending',
      glyph: 'running',
      word: 'Running',
      counts: { passed: 2, running: 1, waiting: 0, failed: 0, unknown: 1 },
    }),
  });

  expect(one(pill, '.ci-count').textContent).toBe('2/3');
});

const EARLIER = 'This may be an earlier answer.';

test('an earlier answer marks a button and says it after the name, with no tooltip', () => {
  const pill = draw({ model: running(), onopen: () => {}, earlier: EARLIER });

  expect(pill.dataset.claim).toBe('carried_over');
  expect(pill.hasAttribute('title')).toBe(false);
  expect(sr(pill)).toEqual(['12 of 44 checks done', ` ${EARLIER}`]);
});

test('an earlier answer on a badge nothing announces is the tooltip alone', () => {
  const pill = draw({ model: running(), announce: false, earlier: EARLIER });

  expect(pill.title).toBe(EARLIER);
  expect(pill.dataset.claim).toBe('carried_over');
  expect(pill.querySelector('.sr-only')).toBeNull();
});

test('a confirmed answer marks nothing', () => {
  const pill = draw({ model: passed(), earlier: '' });

  expect(pill.hasAttribute('data-claim')).toBe(false);
  expect(pill.hasAttribute('title')).toBe(false);
  expect(sr(pill)).toEqual(['44 checks passed']);
});

// The Main branches page redraws a pill under the reader's hands.
test('a new model keeps every node and moves the fill and the count in place', async () => {
  const wired: Element[] = [];
  const opened: string[] = [];
  const wire = (el: HTMLElement) => wired.push(el);
  const screen = await render(CiPill, {
    model: running(12),
    onopen: () => opened.push('first'),
    wire,
  });
  const button = one(screen.container, 'button') as HTMLButtonElement;
  const fill = one(button, '.ci-fill');
  const count = one(button, '.ci-count');
  button.focus();

  await screen.rerender({
    model: running(20),
    onopen: () => opened.push('latest'),
    wire,
  });

  expect(screen.container.querySelector('button')).toBe(button);
  expect(one(button, '.ci-fill')).toBe(fill);
  expect(one(button, '.ci-count')).toBe(count);
  expect(count.textContent).toBe('20/52');
  expect(button.style.getPropertyValue('--fill')).toBe('38.5%');
  expect(document.activeElement).toBe(button);
  button.click();
  expect(opened).toEqual(['latest']);

  await screen.rerender({ model: passed(), onopen: () => {}, wire });
  expect(button.getAttribute('class')).toBe('ci-pill success filled');
  expect(one(button, '.ci-label').textContent).toBe('Passed');
  expect(count.textContent).toBe('');
  expect(button.style.getPropertyValue('--fill')).toBe('100%');
  expect(wired).toEqual([button]);
});

test('a header releases the pill it was built with once it is not adopted', async () => {
  const header = createHeaderParts();
  const el = document.createElement('div');
  header.drawCi(el, { model: passed() });
  expect(one(el, '.ci-label').textContent).toBe('Passed');

  await new Promise((resolve) => setTimeout(resolve));

  expect(el.querySelector('.ci-pill')).toBeNull();
  header.destroy();
});

test('the glyphs are hidden svgs, and an unknown state has none', async () => {
  const known = await render(CheckGlyphs, { state: 'running' });
  const svg = one(known.container, 'svg');

  expect(svg.namespaceURI).toBe('http://www.w3.org/2000/svg');
  expect(svg.getAttribute('class')).toBe('check-glyph check-glyph-arc');
  expect(svg.getAttribute('viewBox')).toBe('0 0 16 16');
  expect(svg.getAttribute('aria-hidden')).toBe('true');
  expect(svg.getAttribute('focusable')).toBe('false');
  expect(svg.firstElementChild?.namespaceURI).toBe(
    'http://www.w3.org/2000/svg',
  );

  const unknown = await render(CheckGlyphs, { state: 'nope' });
  expect(unknown.container.querySelector('svg')).toBeNull();
});

// While the server says a finished check has outdated the counts, the pill
// keeps its word and count, adds a quiet cue for the eye and says so in its
// name. The cue says nothing about which way the checks went.
test('a rechecking pill keeps its word and count and adds the cue', () => {
  const model = ciPillModel({
    cls: 'failure',
    glyph: 'failure',
    word: 'Failed',
    counts,
    rechecking: true,
  });
  const pill = draw({ model, onopen: () => {} });

  expect(words(pill)).toEqual(['Failed', 'Failed']);
  expect(pill.getAttribute('class')).toContain('rechecking');
  const cue = one(pill, '.ci-recheck');
  expect(cue.textContent).toBe('\u21bb');
  expect(cue.getAttribute('aria-hidden')).toBe('true');
  expect(sr(pill)[0]).toContain('The checks are being read again.');
});

test('a plain pill with no counts shows the cue too, a pill without it none', () => {
  const plain = draw({
    model: ciPillModel({
      cls: 'success',
      glyph: 'success',
      word: 'Passed',
      rechecking: true,
    }),
  });
  expect(plain.querySelector('.ci-recheck')).not.toBeNull();
  expect(draw({ model: passed() }).querySelector('.ci-recheck')).toBeNull();
});

test('the cue and the line go when a later model drops the flag', async () => {
  const again = ciPillModel({
    cls: 'success',
    glyph: 'success',
    word: 'Passed',
    rechecking: true,
  });
  const box = new SvelteMap([['model', again]]);
  const target = document.createElement('div');
  const shown = mount(CiPill, {
    target,
    props: {
      get model() {
        return box.get('model') ?? passed();
      },
    },
  });
  expect(target.querySelector('.sr-only')?.textContent).toContain('read again');
  expect(target.querySelector('.ci-recheck')).not.toBeNull();

  box.set('model', passed());
  await tick();

  expect(target.querySelector('.sr-only')?.textContent).not.toContain(
    'read again',
  );
  expect(target.querySelector('.ci-recheck')).toBeNull();
  await unmount(shown);
});

// The pill's counts are drawn by the row (CiTally), so hovering it opens
// nothing (#6158).
test('hovering or tabbing to a button pill opens nothing', async () => {
  const host = document.createElement('div');
  document.body.appendChild(host);
  parts.drawCi(host, { model: failing(), onopen: () => {} });
  const pill = host.firstElementChild as HTMLButtonElement;
  const before = pill.innerHTML;

  await userEvent.hover(pill);
  await userEvent.tab();
  await tick();

  expect(pill.innerHTML).toBe(before);
});

// The ink on the fill is clipped by a percentage of its own box, so that box
// must be the track's, or the ink changes away from the fill's edge (#6131).
test.each([1, 11, 22, 33, 43])(
  'the ink changes where the fill ends, with %i of 44 checks done',
  (done) => {
    const pill = draw({
      model: ciPillModel({
        cls: 'pending',
        glyph: 'running',
        word: 'Running',
        counts: { passed: done, running: 1, waiting: 43 - done, failed: 0 },
      }),
    });
    const over = one(pill, '.ci-label-over');
    const box = over.getBoundingClientRect();
    // inset(0px calc(100% - 25%) 0px 0px): the share of the box left showing.
    const share =
      Number.parseFloat(pill.style.getPropertyValue('--fill')) / 100;
    const clipEdge = box.left + box.width * share;
    const fillEdge = one(pill, '.ci-fill').getBoundingClientRect().right;

    expect(getComputedStyle(over).clipPath).toContain('inset(');
    expect(Math.abs(clipEdge - fillEdge)).toBeLessThan(0.5);
  },
);

test('the ink still changes where the fill ends at 200% text', () => {
  document.documentElement.style.fontSize = '200%';
  try {
    const pill = draw({ model: running(20) });
    const track = one(pill, '.ci-track') as HTMLElement;
    const over = one(pill, '.ci-label-over').getBoundingClientRect();

    expect(over.width).toBeCloseTo(track.clientWidth, 0);
    expect(over.left).toBeCloseTo(
      track.getBoundingClientRect().left + track.clientLeft,
      0,
    );
  } finally {
    document.documentElement.style.fontSize = '';
  }
});

// A linked pull request's capsule is only as wide as its words.
test('a pill inside a linked pull request does not widen', () => {
  const host = document.createElement('div');
  host.className = 'linked-pr with-ci';
  document.body.appendChild(host);
  parts.drawCi(host, { model: running() });
  const track = one(host, '.ci-track');
  const label = one(host, '.ci-label');
  const content = [...label.children].reduce(
    (sum, child) => sum + child.getBoundingClientRect().width,
    0,
  );

  // The glyph, the word and the count, two 6px gaps and 5px and 7px of padding.
  expect(track.clientWidth).toBeCloseTo(content + 24, -0.5);
});

// Forced colours draws a Canvas plate behind text, which would hide the
// HighlightText word on the Highlight fill.
test('the ink on the fill gets no backplate under forced colours', async () => {
  const pill = draw({ model: running(30) });
  await cdp().send('Emulation.setEmulatedMedia', {
    features: [{ name: 'forced-colors', value: 'active' }],
  });
  try {
    const over = one(pill, '.ci-label-over');
    expect(getComputedStyle(over).forcedColorAdjust).toBe('none');
  } finally {
    await cdp().send('Emulation.setEmulatedMedia', {
      features: [{ name: 'forced-colors', value: 'none' }],
    });
  }
});

// Nothing may clip: the widest label is the running one with a three-digit
// count, in a slot at its full width and in a cell too narrow for the slot at
// 200% text.
const widest = () =>
  ciPillModel({
    cls: 'pending',
    glyph: 'running',
    word: 'Running',
    counts: { passed: 123, running: 2, waiting: 331, failed: 0 },
  });
const inCell = (px: number) => {
  const cell = document.createElement('div');
  cell.style.width = `${px}px`;
  cell.className = 'ci-slot';
  document.body.appendChild(cell);
  parts.drawCi(cell, { model: widest() });

  return cell;
};
// How far the label's parts reach past the track, either side. A centred
// flex row overflows both ways, which scrollWidth alone would not show.
const clips = (cell: Element) => {
  const track = one(cell, '.ci-track').getBoundingClientRect();

  return [...cell.querySelectorAll('.ci-label')].flatMap((label) => {
    const own = label as HTMLElement;
    const parts = [...label.children].filter(
      (c) => c.getBoundingClientRect().width > 0,
    );
    const edges = parts.map((c) => c.getBoundingClientRect());

    return [
      own.scrollWidth - own.clientWidth,
      track.left - Math.min(...edges.map((r) => r.left)),
      Math.max(...edges.map((r) => r.right)) - track.right,
    ];
  });
};

test('a running label with a 3-digit count fits the slot without clipping', () => {
  const cell = inCell(400);
  const track = one(cell, '.ci-track') as HTMLElement;

  expect(one(cell, '.ci-count').getAttribute('data-count')).toBe('123/456');
  expect(Math.max(...clips(cell))).toBeLessThanOrEqual(0);
  expect(track.scrollWidth).toBeLessThanOrEqual(track.clientWidth);
});

test.each([
  ['default text', '', 144],
  ['200% text', '200%', 200],
  ['200% text, a phone-width cell', '200%', 170],
])('a narrow cell at %s clips no glyph, word or count', (_, size, px) => {
  document.documentElement.style.fontSize = size;
  try {
    const cell = inCell(px);

    expect(Math.max(...clips(cell))).toBeLessThanOrEqual(0);
  } finally {
    document.documentElement.style.fontSize = '';
  }
});

test('a settled capsule stays as wide as a word needs, a running one takes the cell', async () => {
  const screen = await render(CiPill, { model: passed() });
  const cell = screen.container as HTMLElement;
  cell.className = 'ci-slot';
  const width = () => one(cell, '.ci-track').getBoundingClientRect().width;

  expect(width()).toBe(100);
  expect(cell.getBoundingClientRect().width).toBe(144);
  await screen.rerender({ model: running() });
  expect(width()).toBe(144);
  expect(cell.getBoundingClientRect().width).toBe(144);
});
