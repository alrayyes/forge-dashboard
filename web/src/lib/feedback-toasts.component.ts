import axe from 'axe-core';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { page } from 'vitest/browser';
import { createFeedbackStore, type FeedbackStore } from './feedback.js';
import { mountFeedbackUI, type RevealOutcome } from './feedback-ui.js';

// What the board's action feedback shows and does: the toast stack, the one
// polite live region, a row's waiting chip and its failure line. The store's
// rules are feedback.test.ts; this is feedback-ui.ts drawing them, with the
// app's styles, in the markup Dashboard.svelte gives it.
// Moved from tests/inline-feedback.spec.ts (#5931). What stays there needs the
// live board: the click that starts an action, the snapshot and refresh that
// follow it, the page and filter Show row has to move, the reduced-motion
// sheet and the layout of the whole page. Ticket #714.

const ref = (n: number) => ({
  key: `alpha:owner/repo#${n}`,
  repo: 'owner/repo',
  number: n,
});

let store: FeedbackStore;
let ui: ReturnType<typeof mountFeedbackUI>;
let countdown = 'next refresh in 12s';
let reveal: ((key: string) => RevealOutcome) | undefined;

// The element a test needs, or a failure that names it.
function must<T>(found: T | null | undefined, what: string): T {
  if (found == null) throw new Error(`no ${what} in the page`);
  return found;
}

const toasts = () => [
  ...document.querySelectorAll<HTMLElement>('#feedback-toasts .feedback-toast'),
];
const row = (n: number) =>
  must(
    document.querySelector<HTMLElement>(`[data-pr-key="${ref(n).key}"]`),
    `row ${n}`,
  );
const chipLabel = (n: number) =>
  row(n).querySelector('.wait-chip-label')?.textContent;
const line = (n: number) => row(n).querySelector<HTMLElement>('.row-feedback');
const close = (toast: HTMLElement) =>
  must(
    toast.querySelector<HTMLButtonElement>('.feedback-toast-dismiss'),
    'close button',
  );
const showRow = (toast: HTMLElement) =>
  must(
    [...toast.querySelectorAll('button')].find(
      (b) => b.textContent === 'Show row',
    ),
    'Show row button',
  );

// The board draws a row, then hands it to the feedback layer.
function drawRows(count: number, height = 60) {
  const list = must(document.getElementById('pr-rows'), 'row list');
  for (let n = 1; n <= count; n++) {
    const el = document.createElement('div');
    el.className = 'row';
    el.style.minHeight = `${height}px`;
    el.innerHTML = `<div class="status-cell"><div class="wait-slot"></div></div><span>Pull request ${n}</span>`;
    list.appendChild(el);
    ui.decorateRow(el, ref(n).key);
  }
}

// What Dashboard.svelte's doUpdateBranch does with the store.
const failures = new Set<number>();
function updateBranch(n: number) {
  const actionKey = `update-branch:${n}`;
  store.start({
    actionKey,
    ref: ref(n),
    label: 'Update branch',
    kind: 'update-branch',
    phase: 'queued',
    inline: 'Branch update requested',
    message: 'Branch update requested.',
    retry: () => updateBranch(n),
  });
  if (failures.has(n))
    store.update(actionKey, {
      phase: 'failed',
      inline: 'upstream broke',
      message: 'upstream broke',
      canRetry: true,
      toast: true,
      announce: 'Update branch failed: upstream broke',
    });
  else
    store.update(actionKey, {
      toast: true,
      announce: 'Branch update requested.',
    });
}

beforeEach(async () => {
  failures.clear();
  countdown = 'next refresh in 12s';
  reveal = undefined;
  await page.viewport(1280, 800);
  document.body.innerHTML = `
    <button id="force-refresh-button" type="button">Refresh</button>
    <div id="feedback-live" class="sr-only" role="status" aria-live="polite" aria-atomic="true"></div>
    <ul id="feedback-toasts" class="feedback-toasts" aria-label="Notifications"></ul>
    <div id="pr-rows"></div>`;
  store = createFeedbackStore();
  ui = mountFeedbackUI(store, {
    countdownText: () => countdown,
    revealRow: (key) => reveal?.(key) ?? { kind: 'unavailable' },
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  document.body.replaceChildren();
  document.documentElement.removeAttribute('data-theme');
});

test('two pull requests in flight each show their own waiting chip, the countdown aside', () => {
  drawRows(2);
  updateBranch(1);
  updateBranch(2);
  for (const n of [1, 2]) {
    expect(chipLabel(n)).toBe('Updating branch');
    const hidden = row(n).querySelector('.feedback-countdown');
    expect(hidden?.textContent).toMatch(/next refresh in \d+s/);
    expect(hidden?.getAttribute('aria-hidden')).toBe('true');
  }
  countdown = ' Refreshing…';
  ui.tick();
  expect(row(1).querySelector('.feedback-countdown')?.textContent).toBe(
    ' Refreshing…',
  );
});

test('a queued request raises a success toast with the reference, message, Show row and dismiss', () => {
  drawRows(7);
  updateBranch(7);
  const [toast] = toasts();
  expect(toast.textContent).toContain('owner/repo#7');
  expect(toast.textContent).toContain('Branch update requested.');
  expect(showRow(toast)).toBeTruthy();
  close(toast).click();
  expect(toasts()).toHaveLength(0);
  // Dismissing the toast leaves the row's own chip.
  expect(chipLabel(7)).toBe('Updating branch');
});

test('a success toast dismisses itself after about 6 seconds, and holds while hovered', () => {
  vi.useFakeTimers();
  drawRows(1);
  updateBranch(1);
  const [toast] = toasts();
  toast.dispatchEvent(new MouseEvent('mouseenter'));
  vi.advanceTimersByTime(7500);
  expect(toasts()).toHaveLength(1);

  toast.dispatchEvent(new MouseEvent('mouseleave'));
  // Still there after 4.5 s, so it doesn't vanish early, and gone by 7 s.
  vi.advanceTimersByTime(4500);
  expect(toasts()).toHaveLength(1);
  vi.advanceTimersByTime(2500);
  expect(toasts()).toHaveLength(0);
});

test('a success toast holds while focus is inside it, and goes once focus leaves', () => {
  vi.useFakeTimers();
  drawRows(1);
  updateBranch(1);
  const [toast] = toasts();
  showRow(toast).focus();
  vi.advanceTimersByTime(7500);
  expect(toasts()).toHaveLength(1);

  must(document.getElementById('force-refresh-button'), 'Refresh').focus();
  vi.advanceTimersByTime(7500);
  expect(toasts()).toHaveLength(0);
});

test('an error toast stays until it is dismissed, and the row then shows a Failed line with Retry', () => {
  vi.useFakeTimers();
  failures.add(3);
  drawRows(3);
  updateBranch(3);
  const [toast] = toasts();
  expect(toast.dataset.kind).toBe('error');
  expect(toast.textContent).toContain('owner/repo#3');
  expect(toast.textContent).toContain('upstream broke');
  vi.advanceTimersByTime(7500);
  expect(toasts()).toHaveLength(1);

  // The row's line is up at once and carries the actions; the toast only
  // tells and points at the row.
  expect(line(3)?.hidden).toBe(false);
  expect(toast.textContent).not.toContain('Retry');

  // Dismissing the toast leaves the line.
  close(toast).click();
  expect(toasts()).toHaveLength(0);
  expect(line(3)?.hidden).toBe(false);
  expect(line(3)?.textContent).toContain('Failed');
  expect(line(3)?.textContent).toContain('upstream broke');

  // The mock fails every attempt, so the retry raises its own error toast.
  must(
    line(3)?.querySelector<HTMLButtonElement>('.row-feedback-retry'),
    'Retry button',
  ).click();
  expect(toasts()).toHaveLength(1);
  expect(toasts()[0].dataset.kind).toBe('error');
  close(toasts()[0]).click();
  expect(toasts()).toHaveLength(0);
});

test('at most three toasts show, newest first; the rest stay out of sight', () => {
  for (const n of [1, 2, 3, 4]) failures.add(n);
  drawRows(4);
  for (const n of [1, 2, 3, 4]) {
    updateBranch(n);
    expect(line(n)?.textContent).toContain('Failed');
  }
  expect(toasts()).toHaveLength(3);
  expect(toasts()[0].textContent).toContain('#4');
  expect(toasts()[1].textContent).toContain('#3');
  expect(toasts()[2].textContent).toContain('#2');

  // Dismissing one lets the hidden one in.
  close(toasts()[0]).click();
  expect(toasts()).toHaveLength(3);
  expect(toasts()[2].textContent).toContain('#1');
});

test('each row shows its own state: a waiting chip on one, the failure line on another', () => {
  failures.add(2);
  drawRows(2);
  updateBranch(1);
  updateBranch(2);

  expect(chipLabel(1)).toBe('Updating branch');
  expect(line(1)).toBeNull();
  expect(line(2)?.textContent).toContain('Failed');
  expect(line(2)?.textContent).toContain('upstream broke');
  expect(row(2).querySelector('.wait-chip')).toBeNull();
  expect(toasts()).toHaveLength(2);
});

test('Show row scrolls to the row and focuses it', async () => {
  await page.viewport(1280, 500);
  drawRows(12, 120);
  updateBranch(2);
  window.scrollTo({ top: document.body.scrollHeight, behavior: 'instant' });
  const target = row(2);
  const inView = () => {
    const box = target.getBoundingClientRect();
    return box.bottom > 0 && box.top < window.innerHeight;
  };
  expect(inView()).toBe(false);

  showRow(toasts()[0]).click();
  await expect.poll(inView).toBe(true);
  expect(document.activeElement).toBe(target);
});

test('one polite live region announces each event once, never the countdown', async () => {
  vi.useFakeTimers();
  const live = must(document.getElementById('feedback-live'), 'live region');
  expect(live.getAttribute('aria-live')).toBe('polite');
  // Exactly one live region carries the feedback; toasts are not live
  // themselves, or each message would be read twice.
  drawRows(5);
  updateBranch(5);
  expect(toasts()).toHaveLength(1);
  expect(
    document.querySelectorAll(
      '#feedback-toasts [aria-live], #feedback-toasts[aria-live]',
    ),
  ).toHaveLength(0);

  const spoken: string[] = [];
  new MutationObserver(() => {
    if (live.textContent) spoken.push(live.textContent);
  }).observe(live, { childList: true, characterData: true, subtree: true });
  // Long enough for the countdown to tick, which must never be announced.
  for (let s = 0; s < 4; s++) {
    countdown = `next refresh in ${12 - s}s`;
    vi.advanceTimersByTime(1000);
    ui.tick();
  }
  await Promise.resolve();
  const mentions = spoken.filter((s) => s.includes('Branch update requested'));
  expect(mentions).toHaveLength(1);
  expect(mentions[0]).toContain('owner/repo#5');
  for (const s of spoken) expect(s).not.toMatch(/\d+s\b/);
  expect(live.textContent).toContain('Branch update requested');
});

// The page has no touch drag in a test, so the gesture is sent as the pointer
// events a finger makes (#4020). Each step moves the pointer to `dx` of the
// toast's width from where it started. Resolves to whether the toast is still
// in the page the moment the gesture ends.
function touchDrag(
  toast: HTMLElement,
  steps: number[],
  release: 'up' | 'cancel' | 'hold' = 'up',
  pointerType: 'touch' | 'pen' | 'mouse' = 'touch',
) {
  const box = toast.getBoundingClientRect();
  const event = (x: number, type: string) =>
    new PointerEvent(type, {
      pointerId: 7,
      pointerType,
      isPrimary: true,
      bubbles: true,
      cancelable: true,
      clientX: x,
      clientY: box.top + box.height / 2,
    });
  const x0 = box.left + box.width / 2;
  toast.dispatchEvent(event(x0, 'pointerdown'));
  for (const dx of steps)
    toast.dispatchEvent(event(x0 + dx * box.width, 'pointermove'));
  const last = x0 + (steps.at(-1) ?? 0) * box.width;
  if (release === 'up') toast.dispatchEvent(event(last, 'pointerup'));
  if (release === 'cancel') toast.dispatchEvent(event(last, 'pointercancel'));
  return toast.isConnected;
}

const cancelGesture = (toast: HTMLElement) =>
  toast.dispatchEvent(
    new PointerEvent('pointercancel', {
      pointerId: 7,
      pointerType: 'touch',
      bubbles: true,
    }),
  );
// The drag's own offset. The computed transform also holds the entry
// animation, which is still running when a test starts.
const dragged = (toast: HTMLElement) => toast.style.transform;
const reduceMotion = () =>
  vi.spyOn(window, 'matchMedia').mockImplementation(
    (query) =>
      ({
        matches: query.includes('prefers-reduced-motion: reduce'),
        media: query,
        addEventListener() {},
        removeEventListener() {},
      }) as unknown as MediaQueryList,
  );

for (const [name, dx] of [
  ['left', -0.5],
  ['right', 0.5],
] as const) {
  test(`swiping a toast past a third of its width ${name} removes it`, async () => {
    drawRows(1);
    updateBranch(1);
    touchDrag(toasts()[0], [dx / 2, dx]);
    await expect.poll(() => toasts().length).toBe(0);
  });
}

test('a shorter swipe springs the toast back and it stays', () => {
  drawRows(1);
  updateBranch(1);
  const [toast] = toasts();
  touchDrag(toast, [0.1, 0.2]);
  expect(toasts()).toHaveLength(1);
  expect(dragged(toast)).toBe('');
});

test('the close button still dismisses a toast that has been swiped back', () => {
  drawRows(1);
  updateBranch(1);
  const [toast] = toasts();
  touchDrag(toast, [0.2]);
  close(toast).click();
  expect(toasts()).toHaveLength(0);
});

test('dismissing a toast that has focus hands focus to Refresh', () => {
  drawRows(1);
  updateBranch(1);
  const [toast] = toasts();
  close(toast).focus();
  expect(document.activeElement).toBe(close(toast));
  close(toast).click();
  expect(toasts()).toHaveLength(0);
  expect(document.activeElement).toBe(
    document.getElementById('force-refresh-button'),
  );
});

test('holding a toast mid-drag pauses its timer, and letting go resumes it', () => {
  vi.useFakeTimers();
  drawRows(1);
  updateBranch(1);
  const [toast] = toasts();
  touchDrag(toast, [0.2], 'hold');
  vi.advanceTimersByTime(12_000);
  expect(toasts()).toHaveLength(1);

  cancelGesture(toast);
  vi.advanceTimersByTime(7500);
  expect(toasts()).toHaveLength(0);
});

test('a toast opts out of sideways panning in the browser (touch-action)', () => {
  drawRows(1);
  updateBranch(1);
  expect(getComputedStyle(toasts()[0]).touchAction).toBe('pan-y');
});

test('a mouse drag neither moves nor dismisses a toast, a pen swipe dismisses', async () => {
  drawRows(2);
  updateBranch(1);
  updateBranch(2);
  expect(toasts()).toHaveLength(2);
  const [toast] = toasts();
  touchDrag(toast, [0.25, 0.5], 'hold', 'mouse');
  expect(dragged(toast)).toBe('');
  touchDrag(toast, [0.5], 'up', 'mouse');
  expect(toasts()).toHaveLength(2);
  touchDrag(toast, [0.5], 'up', 'pen');
  await expect.poll(() => toasts().length).toBe(1);
});

test('a cancelled gesture past the threshold springs back, it does not dismiss', () => {
  drawRows(1);
  updateBranch(1);
  const [toast] = toasts();
  touchDrag(toast, [0.25, 0.5], 'hold');
  expect(dragged(toast)).toContain('translateX');
  cancelGesture(toast);
  expect(dragged(toast)).toBe('');
  expect(toasts()).toHaveLength(1);
});

test('a spring-back after a short swipe resumes the auto-dismiss timer', () => {
  vi.useFakeTimers();
  drawRows(1);
  updateBranch(1);
  const [toast] = toasts();
  touchDrag(toast, [0.1, 0.2]);
  expect(toast.style.transform).toBe('');
  vi.advanceTimersByTime(7500);
  expect(toasts()).toHaveLength(0);
});

test('hover or focus ending mid-drag does not restart the paused timer', () => {
  vi.useFakeTimers();
  drawRows(1);
  updateBranch(1);
  const [toast] = toasts();
  touchDrag(toast, [0.2], 'hold');
  toast.dispatchEvent(new MouseEvent('mouseleave'));
  toast.dispatchEvent(new FocusEvent('focusout'));
  vi.advanceTimersByTime(12_000);
  expect(toasts()).toHaveLength(1);
});

test('an error toast, which has no timer, can be swiped away too', async () => {
  failures.add(2);
  drawRows(2);
  updateBranch(2);
  const [toast] = toasts();
  expect(toast.dataset.kind).toBe('error');
  touchDrag(toast, [0.5]);
  await expect.poll(() => toasts().length).toBe(0);
});

test('a touch during the slide-out does not start a second gesture', async () => {
  drawRows(1);
  updateBranch(1);
  const [toast] = toasts();
  touchDrag(toast, [0.5]);
  const second = (type: string, x: number) =>
    new PointerEvent(type, {
      pointerId: 8,
      pointerType: 'touch',
      isPrimary: true,
      bubbles: true,
      clientX: x,
    });
  const x0 = toast.getBoundingClientRect().left;
  toast.dispatchEvent(second('pointerdown', x0));
  toast.dispatchEvent(second('pointermove', x0 + 30));
  expect(toast.style.transform).toContain('120%');
  await expect.poll(() => toasts().length).toBe(0);
});

test('with prefers-reduced-motion, a swiped toast leaves without a slide', () => {
  reduceMotion();
  drawRows(2);
  updateBranch(1);
  // Gone in the same task as the gesture, not after a slide-out.
  expect(touchDrag(toasts()[0], [0.5])).toBe(false);
  expect(toasts()).toHaveLength(0);
});

for (const theme of ['light', 'dark'] as const) {
  test(`a swipe works at 390px and axe stays clean with toasts showing, ${theme}`, async () => {
    document.documentElement.setAttribute('data-theme', theme);
    await page.viewport(390, 844);
    failures.add(2);
    drawRows(2);
    updateBranch(1);
    updateBranch(2);
    expect(toasts()).toHaveLength(2);
    const clean = async () =>
      (
        await axe.run(document.body, {
          runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'],
        })
      ).violations.map((v) => `${v.id}: ${v.help}`);
    expect(await clean(), 'before the swipe').toEqual([]);
    touchDrag(toasts()[0], [0.25, 0.5]);
    await expect.poll(() => toasts().length).toBe(1);
    expect(await clean(), 'after the swipe').toEqual([]);
  });
}

test('the finished state rewrites the toast on screen and restarts its time', () => {
  vi.useFakeTimers();
  drawRows(1);
  updateBranch(1);
  const [toast] = toasts();
  close(toast).focus();
  close(toast).blur();
  vi.advanceTimersByTime(5000);
  store.update('update-branch:1', {
    phase: 'done',
    message: 'Branch updated.',
    toast: true,
  });
  expect(toasts()).toEqual([toast]);
  expect(toast.querySelector('.feedback-toast-message')?.textContent).toBe(
    'Branch updated.',
  );
  vi.advanceTimersByTime(5000);
  expect(toasts()).toHaveLength(1);
  vi.advanceTimersByTime(1500);
  expect(toasts()).toHaveLength(0);
});

test('an error notice stays and its button runs what it was given', () => {
  const run = vi.fn();
  store.notify({
    title: 'Rerun failed checks',
    kind: 'error',
    message: '1 refused.',
    action: { label: 'View details', run },
  });

  const [toast] = toasts();
  expect(toast.dataset.kind).toBe('error');
  [...toast.querySelectorAll('button')]
    .find((b) => b.textContent === 'View details')
    ?.click();

  expect(run).toHaveBeenCalledOnce();
  expect(toasts()).toHaveLength(1);
});
