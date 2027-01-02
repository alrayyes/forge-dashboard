// Rows that enter, leave or move when a live update changes the list (#7897).
// The rows are drawn by a keyed list, which Svelte's animate cannot reach, so
// this is FLIP by hand with the Web Animations API: measure, draw, measure
// again, play the difference. Transform and opacity only.
//
// planMotion decides what moves and is plain data. glideRows does the
// measuring, the ghosts of leaving rows and the playing.

import type { KeyChange } from '#lib/data/key-change.js';
import {
  DURATION,
  EASE,
  ENTER_DROP_PX,
  MOTION_CAP,
  prefersReducedMotion,
} from '#lib/ui/motion.js';

export interface Rect {
  top: number;
  left: number;
  width: number;
  height: number;
}

export interface MotionPlan {
  enter: string[];
  leave: string[];
  move: { key: string; dy: number }[];
}

const NOTHING: MotionPlan = { enter: [], leave: [], move: [] };

export function planMotion(input: {
  added: Set<string>;
  removed: Set<string>;
  before: Map<string, Rect>;
  after: Map<string, Rect>;
  reduced: boolean;
  viewport: { height: number };
}): MotionPlan {
  const { added, removed, before, after, viewport } = input;
  // Nothing was on screen: a first draw has nothing to move from.
  if (input.reduced || before.size === 0) return NOTHING;
  if (added.size + removed.size > MOTION_CAP) return NOTHING;
  const seen = (r: Rect | undefined) =>
    r !== undefined && r.top + r.height > 0 && r.top < viewport.height;
  const enter = [...added].filter((k) => seen(after.get(k)));
  const leave = [...removed].filter((k) => seen(before.get(k)));
  const move = [...after]
    .filter(([key]) => before.has(key) && !added.has(key))
    .map(([key, now]) => ({ key, dy: (before.get(key) as Rect).top - now.top }))
    .filter(
      ({ key, dy }) =>
        Math.abs(dy) >= 1 && (seen(before.get(key)) || seen(after.get(key))),
    );
  return { enter, leave, move };
}

type Playing = {
  cancel(): void;
  onfinish: ((e: any) => void) | null;
  oncancel: ((e: any) => void) | null;
};
type Animate = (
  el: HTMLElement,
  keyframes: Keyframe[],
  options: KeyframeAnimationOptions,
) => Playing;

const realAnimate: Animate = (el, keyframes, options) =>
  el.animate(keyframes, options);

const ROW = '.row[data-pr-key], .row[data-issue-key]';
const keyOf = (row: HTMLElement) =>
  row.dataset.prKey ?? row.dataset.issueKey ?? '';

function measure(list: HTMLElement) {
  const rows = new Map<string, HTMLElement>();
  const rects = new Map<string, Rect>();
  for (const row of list.querySelectorAll<HTMLElement>(ROW)) {
    const { top, left, width, height } = row.getBoundingClientRect();
    rows.set(keyOf(row), row);
    rects.set(keyOf(row), { top, left, width, height });
  }
  return { rows, rects };
}

// A copy of a row that is about to go, to fade where it stood. Not a row any
// more: no key, no ids, no focus and nothing for a reader to hear twice.
function ghostOf(row: HTMLElement, at: Rect): HTMLElement {
  const columns = getComputedStyle(row).gridTemplateColumns;
  const ghost = row.cloneNode(true) as HTMLElement;
  for (const el of [ghost, ...ghost.querySelectorAll<HTMLElement>('[id]')])
    el.removeAttribute('id');
  ghost.removeAttribute('data-pr-key');
  ghost.removeAttribute('data-issue-key');
  ghost.setAttribute('aria-hidden', 'true');
  ghost.setAttribute('inert', '');
  ghost.setAttribute('data-leaving', '');
  Object.assign(ghost.style, {
    position: 'absolute',
    top: '0',
    left: '0',
    margin: '0',
    width: `${at.width}px`,
    pointerEvents: 'none',
  });
  // A row on the list's grid takes its columns from it, which a ghost no
  // longer has: it keeps the widths it had.
  if (columns && columns !== 'none') ghost.style.gridTemplateColumns = columns;
  return ghost;
}

export function createRowMotion(
  deps: {
    animate?: Animate;
    reduced?: () => boolean;
    viewportHeight?: () => number;
  } = {},
) {
  const animate = deps.animate ?? realAnimate;
  const reduced = deps.reduced ?? prefersReducedMotion;
  const viewportHeight = deps.viewportHeight ?? (() => window.innerHeight);
  const running = new Set<Playing>();
  const ghosts = new Set<HTMLElement>();

  function play(
    el: HTMLElement,
    keyframes: Keyframe[],
    duration: number,
    easing: string,
    done?: () => void,
  ) {
    const a = animate(el, keyframes, { duration, easing });
    running.add(a);
    const end = () => {
      running.delete(a);
      done?.();
    };
    a.onfinish = end;
    a.oncancel = end;
  }

  // Ends what is still playing from the last update, so this one measures rows
  // at rest.
  function settle() {
    for (const a of [...running]) a.cancel();
    for (const g of ghosts) g.remove();
    ghosts.clear();
  }

  function leave(
    list: HTMLElement,
    ghost: HTMLElement,
    at: Rect,
    index: number,
  ) {
    list.insertBefore(ghost, list.children[index] ?? null);
    ghosts.add(ghost);
    const now = ghost.getBoundingClientRect();
    const shift = `translate(${at.left - now.left}px, ${at.top - now.top}px)`;
    play(
      ghost,
      [
        { opacity: 1, transform: shift },
        { opacity: 0, transform: shift },
      ],
      DURATION.leave,
      EASE.in,
      () => {
        ghost.remove();
        ghosts.delete(ghost);
      },
    );
  }

  // Runs `draw`, then plays the enter, leave and move of the rows it changed.
  function glide(
    list: HTMLElement | null,
    change: KeyChange,
    draw: () => void,
  ) {
    if (!list || reduced()) {
      settle();
      draw();
      return;
    }
    // Where rows are now includes any motion in flight: the glide carries on
    // from where the eye last saw them.
    const was = measure(list);
    const slots = new Map(
      [...change.removed].flatMap((k) => {
        const row = was.rows.get(k);
        return row
          ? [[k, Array.prototype.indexOf.call(list.children, row)]]
          : [];
      }),
    );
    const copies = new Map(
      [...slots.keys()].map((k) => [
        k,
        ghostOf(was.rows.get(k) as HTMLElement, was.rects.get(k) as Rect),
      ]),
    );
    settle();
    draw();
    const now = measure(list);
    const plan = planMotion({
      added: change.added,
      removed: change.removed,
      before: was.rects,
      after: now.rects,
      reduced: false,
      viewport: { height: viewportHeight() },
    });
    for (const key of plan.enter)
      play(
        now.rows.get(key) as HTMLElement,
        [
          { opacity: 0, transform: `translateY(-${ENTER_DROP_PX}px)` },
          { opacity: 1, transform: 'none' },
        ],
        DURATION.enter,
        EASE.out,
      );
    for (const { key, dy } of plan.move)
      play(
        now.rows.get(key) as HTMLElement,
        [{ transform: `translateY(${dy}px)` }, { transform: 'none' }],
        DURATION.move,
        EASE.out,
      );
    for (const key of plan.leave)
      leave(
        list,
        copies.get(key) as HTMLElement,
        was.rects.get(key) as Rect,
        slots.get(key) as number,
      );
  }

  const byId = (id: string) => document.getElementById(id);
  return {
    glide,
    pulls: (change: KeyChange, draw: () => void) =>
      glide(byId('pr-rows'), change, draw),
    issues: (change: KeyChange, draw: () => void) =>
      glide(byId('issue-rows'), change, draw),
  };
}
