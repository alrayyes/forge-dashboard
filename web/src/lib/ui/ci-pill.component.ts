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

test('the count is always there, hidden from a screen reader, empty when there is none', () => {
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
  expect(one(pill, '.ci-label').textContent).toBe('Running');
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

test('a live pill draws the running glyphs inside its label, hidden from a screen reader', () => {
  const live = one(
    draw({ model: failing() }),
    '.ci-label:not(.ci-label-over) .ci-live',
  );

  expect(
    glyphNames(live).sort((a, b) => (a ?? '').localeCompare(b ?? '')),
  ).toEqual(['arc', 'clock']);
  expect(one(live, 'svg').getAttribute('aria-hidden')).toBe('true');
});

test('a pill that is not live draws no marker', () => {
  expect(draw({ model: failed() }).querySelector('.ci-live')).toBeNull();
});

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

// The popover under a button pill (#6059): drawn only while it is open, and
// never the pill's own words.
const tipOf = (pill: Element) => pill.querySelector('.ci-tip');
const drawButton = (model = failing()) => {
  const host = document.createElement('div');
  host.style.padding = '60px 20px';
  document.body.appendChild(host);
  parts.drawCi(host, { model, onopen: () => {} });

  return host.firstElementChild as HTMLButtonElement;
};

test('the popover is not drawn until the pill is hovered or focused', () => {
  const pill = drawButton();

  expect(tipOf(pill)).toBeNull();
  expect(pill.textContent).not.toContain('checks failed');
});

test('hovering opens it with the summary and a line per state, and leaving closes it', async () => {
  const pill = drawButton();

  await userEvent.hover(pill);

  const tip = one(pill, '.ci-tip');
  expect(one(tip, '.ci-tip-summary').textContent).toBe(
    '13 of 44 checks done, 3 failed',
  );
  expect(
    [...tip.querySelectorAll('.ci-tip-row')].map((r) => r.textContent?.trim()),
  ).toEqual([
    '3 checks failed',
    '3 checks running',
    '28 checks waiting',
    '10 checks passed',
  ]);
  // A glyph, the number and the word: never colour alone.
  expect(one(tip, '.ci-tip-row svg').getAttribute('data-glyph')).toBe('cross');

  await userEvent.unhover(pill);

  expect(tipOf(pill)).toBeNull();
});

test('opens on keyboard focus and closes on blur', async () => {
  const pill = drawButton();

  await userEvent.tab();
  expect(document.activeElement).toBe(pill);
  expect(tipOf(pill)).not.toBeNull();

  pill.blur();
  await tick();
  expect(tipOf(pill)).toBeNull();
});

test('a click focuses the pill without leaving the popover open behind it', async () => {
  const pill = drawButton();

  await userEvent.click(pill);
  await userEvent.unhover(pill);

  expect(document.activeElement).toBe(pill);
  expect(tipOf(pill)).toBeNull();
});

test('stays open while the pointer is over the popover itself', async () => {
  const pill = drawButton();
  await userEvent.hover(pill);

  await userEvent.hover(one(pill, '.ci-tip-box'));

  expect(tipOf(pill)).not.toBeNull();
});

test('Escape closes it and keeps focus, and it comes back on the next focus', async () => {
  const pill = drawButton();
  await userEvent.tab();

  await userEvent.keyboard('{Escape}');

  expect(tipOf(pill)).toBeNull();
  expect(document.activeElement).toBe(pill);

  // Focus leaves and comes back by key. A programmatic focus() leaves
  // :focus-visible to the browser's guess about the last interaction, which a
  // slow runner can get wrong.
  const other = document.createElement('button');
  document.body.appendChild(other);
  await userEvent.tab();
  expect(document.activeElement).toBe(other);
  await userEvent.tab({ shift: true });

  expect(document.activeElement).toBe(pill);
  await expect.poll(() => tipOf(pill)).not.toBeNull();
});

test('Escape that closes the popover goes no further, so it does not close a dialog around the pill', async () => {
  const pill = drawButton();
  const seen: string[] = [];
  const note = (e: KeyboardEvent) => seen.push(e.key);
  document.addEventListener('keydown', note);
  await userEvent.hover(pill);

  await userEvent.keyboard('{Escape}');
  document.removeEventListener('keydown', note);

  expect(tipOf(pill)).toBeNull();
  expect(seen).toEqual([]);
});

test('Escape with the popover shut is left for the dialog around the pill', async () => {
  const pill = drawButton();
  const seen: string[] = [];
  const note = (e: KeyboardEvent) => seen.push(e.key);
  document.addEventListener('keydown', note);
  // A click focuses without :focus-visible, so the popover stays shut.
  await userEvent.click(pill);
  await userEvent.unhover(pill);
  expect(tipOf(pill)).toBeNull();

  await userEvent.keyboard('{Escape}');
  document.removeEventListener('keydown', note);

  expect(seen).toContain('Escape');
});

test('the popover is hidden from a screen reader, so the name speaks once', async () => {
  const pill = drawButton();
  await userEvent.hover(pill);

  expect(one(pill, '.ci-tip').getAttribute('aria-hidden')).toBe('true');
  expect(sr(pill)).toEqual(['13 of 44 checks done, 3 failed']);
  expect(pill.getAttribute('aria-describedby')).toBe(one(pill, '[hidden]').id);
});

test('opening it moves nothing: the pill and the row keep their size', async () => {
  const pill = drawButton();
  const host = pill.parentElement as HTMLElement;
  const before = [pill.getBoundingClientRect(), host.getBoundingClientRect()];

  await userEvent.hover(pill);

  const after = [pill.getBoundingClientRect(), host.getBoundingClientRect()];
  expect(after.map((r) => [r.width, r.height])).toEqual(
    before.map((r) => [r.width, r.height]),
  );
});

test('stays inside the screen when the pill sits at its right edge', async () => {
  const pill = drawButton();
  (pill.parentElement as HTMLElement).style.paddingLeft =
    `${document.documentElement.clientWidth - 90}px`;

  await userEvent.hover(pill);

  const box = one(pill, '.ci-tip-box').getBoundingClientRect();
  expect(box.right).toBeLessThanOrEqual(document.documentElement.clientWidth);
  expect(box.left).toBeGreaterThanOrEqual(0);
});

test('a badge, and a pill with nothing to add, have no popover', async () => {
  const badge = draw({ model: failing() });
  await userEvent.hover(badge);
  expect(tipOf(badge)).toBeNull();

  const clean = drawButton(passed());
  await userEvent.hover(clean);
  expect(tipOf(clean)).toBeNull();
});

test('a touch tap does not open it, so the tap goes to the dialog', () => {
  const pill = drawButton();

  pill.dispatchEvent(
    new PointerEvent('pointerenter', { pointerType: 'touch' }),
  );

  expect(tipOf(pill)).toBeNull();
});

// The Escape listener a popover adds to the document lives only as long as
// the pill: a redraw or a release while it is open must not leave it behind to
// swallow the next Escape, a dialog's included.
const escapes = async (): Promise<string[]> => {
  const seen: string[] = [];
  const note = (e: KeyboardEvent) => seen.push(e.key);
  document.addEventListener('keydown', note);
  await userEvent.keyboard('{Escape}');
  document.removeEventListener('keydown', note);

  return seen;
};

test('a pill released while its popover is open leaves Escape for the page', async () => {
  const pill = drawButton();
  const host = pill.parentElement as HTMLElement;
  await userEvent.hover(pill);
  expect(tipOf(pill)).not.toBeNull();

  parts.release(host);
  host.remove();

  expect(await escapes()).toEqual(['Escape']);
});

test('a pill released while it holds keyboard focus leaves Escape for the page', async () => {
  const pill = drawButton();
  const host = pill.parentElement as HTMLElement;
  await userEvent.tab();
  expect(tipOf(pill)).not.toBeNull();

  parts.release(host);
  host.remove();

  expect(await escapes()).toEqual(['Escape']);
});

const dialogWith = (inside: HTMLElement) => {
  const dialog = document.createElement('dialog');
  const close = document.createElement('button');
  close.textContent = 'Close';
  dialog.append(close, inside);
  document.body.appendChild(dialog);
  dialog.showModal();

  return dialog;
};

test('Escape closes a dialog around a pill whose popover is shut', async () => {
  const host = document.createElement('div');
  parts.drawCi(host, { model: failing(), onopen: () => {} });
  const dialog = dialogWith(host);
  expect(tipOf(host.firstElementChild as Element)).toBeNull();

  await userEvent.keyboard('{Escape}');

  expect(dialog.open).toBe(false);
});

test('a pill released while open does not keep a dialog from closing on Escape', async () => {
  const host = document.createElement('div');
  parts.drawCi(host, { model: failing(), onopen: () => {} });
  const dialog = dialogWith(host);
  await userEvent.hover(host.firstElementChild as Element);
  expect(tipOf(host.firstElementChild as Element)).not.toBeNull();

  parts.release(host);
  host.remove();
  await userEvent.keyboard('{Escape}');

  expect(dialog.open).toBe(false);
});

test('the popover reopens when the dialog it opened closes and focus returns to the pill', async () => {
  const pill = drawButton();
  await userEvent.tab();
  expect(document.activeElement).toBe(pill);
  const dialog = document.createElement('dialog');
  dialog.innerHTML = '<button>Close</button>';
  document.body.appendChild(dialog);
  dialog.showModal();
  await tick();
  expect(tipOf(pill)).toBeNull();

  await userEvent.keyboard('{Escape}');
  await tick();

  expect(dialog.open).toBe(false);
  expect(document.activeElement).toBe(pill);
  expect(tipOf(pill)).not.toBeNull();
});

// The browser sends pointerleave for a pill a modal has covered a frame or so
// late, and a quick Escape lands first (#6121). The pointerenter is dispatched
// by hand so that no leave ever follows, which holds that moment still.
test('Escape closes the dialog a hovered pill opened, before the pointer is seen to leave', async () => {
  const dialog = document.createElement('dialog');
  dialog.innerHTML = '<button>Close</button>';
  document.body.appendChild(dialog);
  const host = document.createElement('div');
  document.body.appendChild(host);
  parts.drawCi(host, { model: failing(), onopen: () => dialog.showModal() });
  const pill = host.firstElementChild as HTMLButtonElement;
  // The popover's listeners arrive with an effect, so enter until it opens.
  await expect
    .poll(() => {
      pill.dispatchEvent(
        new PointerEvent('pointerenter', { pointerType: 'mouse' }),
      );
      return tipOf(pill);
    })
    .not.toBeNull();

  pill.click();
  await userEvent.keyboard('{Escape}');

  expect(dialog.open).toBe(false);
});

// A tab bar fixed along the bottom of a phone is not room for the popover.
const nearBottom = (fromBottom: number) => {
  const host = document.createElement('div');
  host.style.cssText = `position:absolute;left:20px;top:${window.innerHeight - fromBottom}px`;
  document.body.appendChild(host);
  parts.drawCi(host, { model: failed(), onopen: () => {} });

  return host.firstElementChild as HTMLButtonElement;
};
const bottomNav = (height: number) => {
  const bar = document.createElement('nav');
  bar.className = 'bottom-nav';
  bar.style.cssText = `position:fixed;left:0;right:0;bottom:0;height:${height}px`;
  document.body.appendChild(bar);

  return bar;
};
const tipHeight = async (pill: HTMLElement) => {
  await userEvent.hover(pill);
  const height = one(pill, '.ci-tip-box').getBoundingClientRect().height;
  await userEvent.unhover(pill);

  return height;
};

// How far from the bottom a pill sits so its popover ends 30px above it.
const roomFor = async (probe: HTMLElement) =>
  (await tipHeight(probe)) + probe.getBoundingClientRect().height + 30;

test('flips above the pill when it would run off the bottom and there is more room above', async () => {
  const pill = nearBottom(40);

  await userEvent.hover(pill);

  expect(one(pill, '.ci-tip').hasAttribute('data-above')).toBe(true);
  expect(one(pill, '.ci-tip-box').getBoundingClientRect().top).toBeLessThan(
    pill.getBoundingClientRect().top,
  );
});

test('stays below the pill when it fits', async () => {
  const pill = nearBottom(400);

  await userEvent.hover(pill);

  expect(one(pill, '.ci-tip').hasAttribute('data-above')).toBe(false);
});

test('a fixed bottom bar takes room from the popover, so it flips above', async () => {
  const probe = nearBottom(300);
  const room = await roomFor(probe);
  document.body.replaceChildren();
  const pill = nearBottom(room);
  await userEvent.hover(pill);
  expect(one(pill, '.ci-tip').hasAttribute('data-above')).toBe(false);
  await userEvent.unhover(pill);

  bottomNav(60);
  await userEvent.hover(pill);

  expect(one(pill, '.ci-tip').hasAttribute('data-above')).toBe(true);
});

test('a bottom bar that is not shown, as on a desktop, takes no room', async () => {
  const probe = nearBottom(300);
  const room = await roomFor(probe);
  document.body.replaceChildren();
  const pill = nearBottom(room);
  bottomNav(60).style.display = 'none';

  await userEvent.hover(pill);

  expect(one(pill, '.ci-tip').hasAttribute('data-above')).toBe(false);
});

test('a bottom bar that is not fixed takes no room', async () => {
  const probe = nearBottom(300);
  const room = await roomFor(probe);
  document.body.replaceChildren();
  const pill = nearBottom(room);
  const bar = bottomNav(60);
  bar.style.position = 'static';

  await userEvent.hover(pill);

  expect(one(pill, '.ci-tip').hasAttribute('data-above')).toBe(false);
});

// The popover's rows wear the pipeline dialog's state colours (#6099). Each
// kind is compared with the dialog's status badge for the same state, so a
// colour changed in one place and not the other turns this red.
const DIALOG_STATE: Record<string, string> = {
  failed: 'failure',
  running: 'running',
  waiting: 'queued',
  held: 'awaiting_approval',
  unknown: 'unknown',
  cancelled: 'cancelled',
  passed: 'success',
  skipped: 'skipped',
};

test.each(Object.entries(DIALOG_STATE))(
  'the %s row is drawn in the pipeline dialog colour for %s',
  async (kind, state) => {
    const counts = {
      passed: 10,
      running: 1,
      waiting: 1,
      failed: 1,
      skipped: 1,
      unknown: 1,
      cancelled: 1,
      held: 1,
    };
    const pill = drawButton(
      ciPillModel({
        cls: 'failure',
        glyph: 'failure',
        word: 'Failed',
        reportsQueued: true,
        counts,
      }),
    );
    const badge = document.createElement('span');
    badge.className = `pipeline-check-status ${state}`;
    document.body.appendChild(badge);

    await userEvent.hover(pill);

    const row = one(pill, `.ci-tip-row[data-kind="${kind}"]`);
    const want = getComputedStyle(badge).color;
    expect(getComputedStyle(row).color).toBe(want);
    // The glyph strokes in currentColor, so it follows the row.
    expect(getComputedStyle(one(row, 'svg')).stroke).toBe(want);
  },
);

const allRows = () =>
  drawButton(
    ciPillModel({
      cls: 'failure',
      glyph: 'failure',
      word: 'Failed',
      reportsQueued: true,
      counts: {
        passed: 10,
        running: 1,
        waiting: 1,
        failed: 1,
        skipped: 1,
        unknown: 1,
        cancelled: 1,
        held: 1,
      },
    }),
  );

// The open popover under axe, in both themes: colour-contrast included, which
// axe only checks when the rule really applies to the row.
test.each(['light', 'dark'])(
  'the open popover has no axe violations in the %s theme',
  async (theme) => {
    document.documentElement.dataset.theme = theme;
    try {
      const pill = allRows();
      await userEvent.hover(pill);
      const tip = one(pill, '.ci-tip');
      expect(tip.querySelectorAll('.ci-tip-row')).toHaveLength(8);

      // The popover is aria-hidden, which axe skips; scan a copy without it.
      tip.removeAttribute('aria-hidden');
      const result = await axe.run(tip, {
        runOnly: ['color-contrast'],
      });

      expect(result.violations).toEqual([]);
      expect(result.passes.length + result.incomplete.length).toBeGreaterThan(
        0,
      );
    } finally {
      delete document.documentElement.dataset.theme;
    }
  },
);

test('the rows keep their glyph and word under forced colours', async () => {
  const pill = allRows();
  await userEvent.hover(pill);
  const rows = [...pill.querySelectorAll('.ci-tip-row')];
  const colours = () => rows.map((r) => getComputedStyle(r).color);
  const stateColours = colours();

  await cdp().send('Emulation.setEmulatedMedia', {
    features: [{ name: 'forced-colors', value: 'active' }],
  });
  try {
    expect(matchMedia('(forced-colors: active)').matches).toBe(true);
    // The state colours give way to system ones, so the rows no longer wear them.
    for (const [i, c] of colours().entries()) {
      expect(c).not.toBe(stateColours[i]);
    }
    // Glyph and word still tell the rows apart.
    const seen = rows.map((r) => [
      r.querySelector('svg')?.getAttribute('data-glyph'),
      r.textContent?.trim().replace(/^\d+ checks? /, ''),
    ]);
    expect(new Set(seen.map((x) => x.join())).size).toBe(rows.length);
    expect(seen.every(([g, w]) => g && w)).toBe(true);
  } finally {
    await cdp().send('Emulation.setEmulatedMedia', {
      features: [{ name: 'forced-colors', value: 'none' }],
    });
  }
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

  // The glyph and the word, one 6px gap and 5px and 7px of padding.
  expect(track.clientWidth).toBeCloseTo(content + 18, -0.5);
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
