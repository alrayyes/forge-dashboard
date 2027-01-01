// The hover and focus effect of an Insights chart (#7422). A chart opts in
// with data attributes and style.css draws the result:
//   {@attach chartHover} and data-chart on the chart,
//   data-chart-row on each row,
//   data-chart-track, data-chart-bar and data-chart-label inside a row.
// The pointer, a tap or the keyboard picks a row; the row gets data-active and
// the chart data-showing. The chart is one tab stop and the arrows move.

// The space after a bar, and how much of a bar's end stays in sight past a
// label drawn inside it.
const AFTER_GAP = 8;
const END_SHOWING = 12;

import { touchTip } from './touch-tip';

// Where a label starts, from the track's left edge: after the bar if it fits,
// else inside the bar, else ending at the track's right edge. That last one is
// negative for a label wider than the track, which then covers the row's name.
export function labelLeft({
  track,
  bar,
  label,
}: {
  track: number;
  bar: number;
  label: number;
}): number {
  if (bar + AFTER_GAP + label <= track) return bar + AFTER_GAP;
  if (bar - END_SHOWING - label >= 0) return bar - END_SHOWING - label;
  return track - label;
}

const percentOf = (count: number, total: number) =>
  total > 0 ? Math.round((count / total) * 100) : 0;

export function shareLabel(count: number, total: number): string {
  return `${count} of ${total} · ${percentOf(count, total)}%`;
}

// A busiest repo's row already shows its count, so its label gives the share.
export function openShareLabel(count: number, total: number): string {
  return `${percentOf(count, total)}% of ${total} open`;
}

// A rate limit row's label gives how much of the budget is left. A count past
// its limit means the limit is not this budget's (see budgetLeftText), so it
// stops at 100%.
export function leftShareLabel(remaining: number, limit: number): string {
  return `${Math.min(100, percentOf(remaining, limit))}% left`;
}

// Which of `rows` equal slots a pointer at `x` is over, for a drawing of the
// chart that has no rows of its own (the Backlog line); -1 with none.
export function slotAt({
  x,
  left,
  width,
  rows,
}: {
  x: number;
  left: number;
  width: number;
  rows: number;
}): number {
  if (width <= 0 || rows <= 0) return -1;
  const slot = Math.floor(((x - left) / width) * rows);
  return Math.min(rows - 1, Math.max(0, slot));
}

const STEPS: Record<string, number> = {
  ArrowDown: 1,
  ArrowRight: 1,
  ArrowUp: -1,
  ArrowLeft: -1,
};

// `onShow` hears each change of the shown row, or null when none is, for a
// chart whose figures follow its rows (Backlog). `mirror` is a drawing of the
// same rows in equal slots, such as the Backlog line: pointing at it or
// touching it picks the row under that slot, with the same effect.
export function chartHover(
  chart: HTMLElement,
  onShow?: (row: HTMLElement | null) => void,
  mirror?: HTMLElement | null,
): () => void {
  const rows = [...chart.querySelectorAll<HTMLElement>('[data-chart-row]')];
  // The pointer's row wins over the keyboard's while it is there.
  let pointed: HTMLElement | null = null;
  let focused: HTMLElement | null = null;
  // Escape leaves this row alone until the pointer leaves it: hiding the label
  // under a resting pointer fires pointerover on the row again.
  let dismissed: HTMLElement | null = null;

  const part = (row: HTMLElement, name: string) =>
    row.querySelector<HTMLElement>(`[data-chart-${name}]`);

  function place(row: HTMLElement) {
    const track = part(row, 'track');
    const bar = part(row, 'bar');
    const label = part(row, 'label');
    if (!track || !bar || !label) return;
    const box = track.getBoundingClientRect();
    // No wider than from the row's edge to the track's end: at large text the
    // label wraps there instead of widening the page.
    label.style.maxWidth = `${box.right - row.getBoundingClientRect().left}px`;
    const left = labelLeft({
      track: box.width,
      bar: bar.getBoundingClientRect().width,
      label: label.offsetWidth,
    });
    label.style.left = `${left}px`;
  }

  function draw() {
    const active = pointed ?? focused;
    for (const row of rows) row.toggleAttribute('data-active', row === active);
    chart.toggleAttribute('data-showing', active !== null);
    if (active) place(active);
    onShow?.(active);
  }

  function tabStop(stop: HTMLElement) {
    for (const row of rows) row.tabIndex = row === stop ? 0 : -1;
  }

  const rowOf = (target: EventTarget | null) =>
    rows.find((row) => row.contains(target as Node)) ?? null;

  const listening = new AbortController();
  const listen = <K extends keyof DocumentEventMap>(
    target: EventTarget,
    type: K,
    handle: (event: DocumentEventMap[K]) => void,
  ) =>
    target.addEventListener(type, handle as EventListener, {
      signal: listening.signal,
    });

  const point = (event: PointerEvent) => {
    const row = rowOf(event.target);
    if (!row || (event.type === 'pointerover' && row === dismissed)) return;
    dismissed = null;
    pointed = row;
    draw();
  };
  listen(chart, 'pointerover', point);
  listen(chart, 'pointerdown', point);
  const pointMirror = (event: PointerEvent) => {
    if (!mirror) return;
    const box = mirror.getBoundingClientRect();
    const at = slotAt({
      x: event.clientX,
      left: box.left,
      width: box.width,
      rows: rows.length,
    });
    if (at < 0 || rows[at] === pointed) return;
    dismissed = null;
    pointed = rows[at];
    draw();
  };
  // A finger leaves as it lifts, so only a mouse's or a pen's leaving counts.
  const leave = (event: PointerEvent) => {
    if (event.pointerType === 'touch') return;
    dismissed = null;
    pointed = null;
    // A click focuses its row; only a keyboard's focus outlasts the pointer.
    if (focused && !focused.matches(':focus-visible')) focused = null;
    draw();
  };
  listen(chart, 'pointerleave', leave);
  if (mirror) {
    for (const type of ['pointerover', 'pointermove', 'pointerdown'] as const)
      listen(mirror, type, pointMirror);
    listen(mirror, 'pointerleave', leave);
  }
  listen(document, 'pointerdown', (event) => {
    if (
      chart.contains(event.target as Node) ||
      mirror?.contains(event.target as Node)
    )
      return;
    pointed = null;
    focused = null;
    draw();
  });
  listen(chart, 'focusin', (event) => {
    focused = rowOf(event.target);
    if (focused) tabStop(focused);
    draw();
  });
  listen(chart, 'focusout', () => {
    focused = null;
    draw();
  });
  listen(chart, 'keydown', (event) => {
    const at = rows.indexOf(rowOf(event.target) as HTMLElement);
    if (at < 0 || event.altKey || event.ctrlKey || event.metaKey) return;
    let next: number;
    if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = rows.length - 1;
    else if (event.key in STEPS) next = at + STEPS[event.key];
    else return;
    event.preventDefault();
    const row = rows[Math.min(rows.length - 1, Math.max(0, next))];
    pointed = null;
    focused = row;
    tabStop(row);
    row.focus();
    draw();
  });
  // On the document: a hovered label is dismissed with focus elsewhere too.
  listen(document, 'keydown', (event) => {
    if (event.key !== 'Escape') return;
    dismissed = pointed;
    pointed = null;
    focused = null;
    draw();
  });

  // A bar or a label that changes size under a shown label moves it.
  const resized = new ResizeObserver(() => {
    const active = pointed ?? focused;
    if (active) place(active);
  });
  for (const row of rows)
    for (const name of ['track', 'bar', 'label']) {
      const element = part(row, name);
      if (element) resized.observe(element);
    }

  // A label a finger opened closes by itself (touch-tip.ts, #8308).
  const closeTouch = {
    show() {},
    hide() {
      pointed = null;
      focused = null;
      draw();
    },
  };
  const stopTouch = touchTip(chart, closeTouch);
  const stopMirrorTouch = mirror ? touchTip(mirror, closeTouch) : () => {};

  if (rows[0]) tabStop(rows[0]);
  return () => {
    stopTouch();
    stopMirrorTouch();
    listening.abort();
    resized.disconnect();
  };
}
