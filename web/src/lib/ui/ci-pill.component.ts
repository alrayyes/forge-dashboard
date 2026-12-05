import { mount, tick, unmount } from 'svelte';
import { SvelteMap } from 'svelte/reactivity';
import { afterEach, expect, test } from 'vitest';
import { render } from 'vitest-browser-svelte';
import CheckGlyphs from './CheckGlyphs.svelte';
import CiPill from './CiPill.svelte';
import { ciPillModel } from './ci-pill-model.js';
import { createDrawnParts, createHeaderParts } from './drawn-parts.js';

// The CI pill's markup. Its words and classes are the model's, tested in
// ci-pill-model.test.ts.

const counts = { passed: 8, running: 1, waiting: 2, failed: 3 };
const failed = () =>
  ciPillModel({ cls: 'failure', glyph: 'failure', word: 'Failed', counts });
const cancelled = () =>
  ciPillModel({
    cls: 'cancelled',
    glyph: 'cancelled',
    word: 'Cancelled',
    counts: { passed: 4, running: 0, waiting: 0, failed: 0, cancelled: 9 },
  });
const passed = () =>
  ciPillModel({ cls: 'success', glyph: 'success', word: 'Passed' });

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

test('a badge adds a hidden line saying the name and hides the sighted word', () => {
  const pill = draw({ model: failed() });

  expect(pill.tagName).toBe('SPAN');
  // Specs pin class strings whole, so no scoping class may join them.
  expect(pill.getAttribute('class')).toBe(failed().classes);
  expect(one(pill, '.sr-only').textContent).toBe(failed().name);
  expect(one(pill, '.ci-seg-label').getAttribute('aria-hidden')).toBe('true');
  expect(pill.hasAttribute('aria-label')).toBe(false);
  expect(pill.hasAttribute('title')).toBe(false);
});

test('announce false leaves the badge without the hidden line', () => {
  const pill = draw({ model: failed(), announce: false });

  expect(pill.querySelector('.sr-only')).toBeNull();
  expect(one(pill, '.ci-seg-label').hasAttribute('aria-hidden')).toBe(false);
});

test('a button is named by its model and opens the pipeline', () => {
  const opened: HTMLElement[] = [];
  const pill = draw({
    model: failed(),
    id: 'p-1',
    onopen: (button) => opened.push(button),
  }) as HTMLButtonElement;

  expect(pill.tagName).toBe('BUTTON');
  expect(pill.type).toBe('button');
  expect(pill.id).toBe('p-1');
  expect(pill.getAttribute('aria-label')).toBe(
    `${failed().name}. Open pipeline`,
  );
  expect(pill.querySelector('.sr-only')).toBeNull();
  // Listening in the turn it is drawn.
  pill.click();
  expect(opened).toEqual([pill]);
});

// The segment tips' click listener goes on first, so a tip is already gone
// when the pipeline opens, and a tap they keep never opens it.
test('the open click runs after the segment tips have had the click', () => {
  const seen: (string | null)[] = [];
  const pill = draw({
    model: failed(),
    onopen: (button) => seen.push(button.getAttribute('aria-describedby')),
  });
  pill.dispatchEvent(
    new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }),
  );
  expect(pill.getAttribute('aria-describedby')).toBe('ci-pill-tip');

  pill.click();

  expect(seen).toEqual([null]);
});

test('a badge never takes the id', () => {
  expect(draw({ model: failed(), id: 'p-1' }).id).toBe('');
});

test('the segment tips listen in the turn the pill is drawn', () => {
  const pill = draw({ model: failed(), onopen: () => {} });

  pill.dispatchEvent(
    new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }),
  );

  expect(pill.getAttribute('aria-describedby')).toBe('ci-pill-tip');
  expect(one(document.body, '#ci-pill-tip').textContent).toBe(failed().tips[0]);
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
  expect(target.textContent).toBe('Passed');
  await unmount(other);
});

test('a plain pill draws its glyph and word, or a dot when it has none', () => {
  const plain = draw({ model: passed() });
  const bare = draw({
    model: ciPillModel({ cls: 'none', glyph: '', word: 'No checks' }),
  });

  expect(plain.firstElementChild?.tagName).toBe('svg');
  expect(plain.textContent).toBe('Passed');
  expect(bare.firstElementChild?.getAttribute('class')).toBe('dot');
  expect(bare.textContent).toBe('No checks');
});

test('the text reads the word and each count after a space', () => {
  const pill = draw({ model: failed(), onopen: () => {} });

  expect(pill.textContent).toBe(
    `Failed ${failed()
      .segments.map((s) => s.n)
      .join(' ')}`,
  );
});

test('every count carries its glyph and is hidden from a screen reader', () => {
  const seg = one(draw({ model: failed() }), '.ci-seg-waiting');

  expect(seg.getAttribute('class')).toBe('ci-seg ci-seg-waiting');
  expect(seg.getAttribute('aria-hidden')).toBe('true');
  expect(glyphNames(seg)).toHaveLength(1);
  expect(seg.textContent).toBe('2');
});

test('a live pill draws the running glyphs inside its label, hidden from a screen reader', () => {
  const live = one(draw({ model: failed() }), '.ci-seg-label .ci-live');

  expect(live.getAttribute('aria-hidden')).toBe('true');
  expect(glyphNames(live).sort()).toEqual(['arc', 'clock']);
});

test('the label wraps its word apart from the marker, so a phone can drop the word alone', () => {
  const word = one(draw({ model: failed() }), '.ci-seg-label .ci-word');

  expect(word.textContent).toBe('Failed');
  expect(word.querySelector('.ci-live')).toBeNull();
});

test('a pill that is not live draws no marker', () => {
  const done = ciPillModel({
    cls: 'failure',
    glyph: 'failure',
    word: 'Failed',
    counts: { passed: 4, running: 0, waiting: 0, failed: 1 },
  });

  expect(draw({ model: done }).querySelector('.ci-live')).toBeNull();
});

test('a cancelled pill with counts draws the segmented parts, not one text run (#4323)', () => {
  const pill = draw({ model: cancelled(), onopen: () => {} });
  const kept = one(pill, '.ci-seg-passed');
  const stopped = one(pill, '.ci-seg-cancelled');

  expect(pill.querySelector('.ci-cancel')).toBeNull();
  expect(one(pill, '.ci-word').textContent).toBe('Cancelled');
  expect(kept.textContent).toBe('4');
  expect(kept.getAttribute('aria-hidden')).toBe('true');
  expect(glyphNames(stopped)).toEqual(['stop']);
  expect(stopped.textContent).toBe('9');
  // One tooltip pattern everywhere (#4422): no native title.
  expect(pill.hasAttribute('title')).toBe(false);
  expect(kept.getAttribute('data-tip')).toBe('4 checks passed');
  expect(stopped.getAttribute('data-tip')).toBe('9 checks cancelled');
  expect(pill.getAttribute('aria-label')).toBe(
    `${cancelled().name} Open pipeline`,
  );
});

test('a cancelled badge says its name in the hidden line', () => {
  const pill = draw({ model: cancelled() });

  expect(one(pill, '.sr-only').textContent).toBe(cancelled().name);
});

test('an unknown check is drawn with its own glyph', () => {
  const pill = draw({
    model: ciPillModel({
      cls: 'pending',
      glyph: 'running',
      word: 'Running',
      counts: { passed: 2, running: 0, waiting: 0, failed: 0, unknown: 1 },
      segmented: true,
    }),
  });

  expect(glyphNames(one(pill, '.ci-seg-unknown'))).toEqual(['question']);
});

const EARLIER = 'This may be an earlier answer.';

test('an earlier answer marks a button and joins its name', () => {
  const pill = draw({ model: failed(), onopen: () => {}, earlier: EARLIER });

  expect(pill.dataset.claim).toBe('carried_over');
  expect(pill.title).toBe(EARLIER);
  expect(pill.getAttribute('aria-label')).toBe(
    `${failed().name}. Open pipeline ${EARLIER}`,
  );
  expect(pill.querySelector('.sr-only')).toBeNull();
});

test('an earlier answer on a badge is said after its own hidden line', () => {
  const pill = draw({ model: failed(), earlier: EARLIER });
  const lines = [...pill.querySelectorAll('.sr-only')].map(
    (e) => e.textContent,
  );

  expect(lines).toEqual([failed().name, ` ${EARLIER}`]);
  expect(pill.lastElementChild?.textContent).toBe(` ${EARLIER}`);
});

test('an earlier answer on a badge nothing announces is the tooltip alone', () => {
  const pill = draw({ model: failed(), announce: false, earlier: EARLIER });

  expect(pill.title).toBe(EARLIER);
  expect(pill.dataset.claim).toBe('carried_over');
  expect(pill.querySelector('.sr-only')).toBeNull();
});

test('a confirmed answer marks nothing', () => {
  const pill = draw({ model: passed(), earlier: '' });

  expect(pill.hasAttribute('data-claim')).toBe(false);
  expect(pill.hasAttribute('title')).toBe(false);
  expect(pill.querySelector('.sr-only')).toBeNull();
});

// The Main branches page redraws a pill under the reader's hands.
test('a new model keeps the button and replaces what is in it', async () => {
  const wired: Element[] = [];
  const opened: string[] = [];
  const wire = (el: HTMLElement) => wired.push(el);
  const screen = await render(CiPill, {
    model: failed(),
    onopen: () => opened.push('first'),
    wire,
  });
  const button = one(screen.container, 'button') as HTMLButtonElement;
  button.focus();
  button.dispatchEvent(
    new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }),
  );
  const segment = one(button, '.ci-seg-passed');

  await screen.rerender({
    model: failed(),
    onopen: () => opened.push('latest'),
    wire,
  });

  expect(screen.container.querySelector('button')).toBe(button);
  expect(document.activeElement).toBe(button);
  // A tip follows its segment only once the old node has gone.
  expect(segment.isConnected).toBe(false);
  expect(button.getAttribute('aria-describedby')).toBe('ci-pill-tip');
  button.click();
  expect(opened).toEqual(['latest']);

  await screen.rerender({ model: passed(), onopen: () => {}, wire });
  expect(button.getAttribute('class')).toBe('ci-pill success');
  expect(button.textContent).toBe('Passed');
  expect(button.getAttribute('aria-label')).toBe('Passed. Open pipeline');
  expect(wired).toEqual([button]);
});

test('a header releases the pill it was built with once it is not adopted', async () => {
  const header = createHeaderParts();
  const el = document.createElement('div');
  header.drawCi(el, { model: passed() });
  expect(el.textContent).toBe('Passed');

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
// keeps its word and counts and adds a quiet cue. The cue says nothing about
// which way the checks went.
test('a rechecking pill keeps its word and counts and adds the cue', () => {
  const model = ciPillModel({
    cls: 'failure',
    glyph: 'failure',
    word: 'Failed',
    counts,
    rechecking: true,
  });
  const pill = draw({ model, onopen: () => {} });

  expect(one(pill, '.ci-word').textContent).toBe('Failed');
  expect(pill.querySelectorAll('.ci-seg:not(.ci-seg-label)')).toHaveLength(4);
  const cue = one(pill, '.ci-recheck');
  expect(cue.textContent).toBe('Rechecking');
  expect(cue.getAttribute('aria-hidden')).toBe('true');
  expect(pill.getAttribute('aria-label')).toContain('Rechecking');
  expect(pill.getAttribute('aria-label')).toContain('Failed');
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
  expect(plain.querySelector('.ci-recheck')?.textContent).toBe('Rechecking');
  expect(draw({ model: passed() }).querySelector('.ci-recheck')).toBeNull();
});

test('the cue goes when a later model drops the flag', async () => {
  const box = new SvelteMap([
    [
      'model',
      ciPillModel({
        cls: 'success',
        glyph: 'success',
        word: 'Passed',
        rechecking: true,
      }),
    ],
  ]);
  const target = document.createElement('div');
  const shown = mount(CiPill, {
    target,
    props: {
      get model() {
        return box.get('model') ?? passed();
      },
    },
  });
  expect(target.querySelector('.ci-recheck')).not.toBeNull();

  box.set('model', passed());
  await tick();

  expect(target.querySelector('.ci-recheck')).toBeNull();
  await unmount(shown);
});
