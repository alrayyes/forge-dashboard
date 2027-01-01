// A tip opens rightwards from its host, so one near the right edge of what
// clips it is moved back (#8473, #9286). Anchor positioning would do it in CSS,
// but is not Baseline yet.

/** How close to an edge a tip may sit. */
const EDGE = 8;

type Sides = { left: number; right: number };

/** How far, in px and never rightwards, to move a tip so it ends inside the
 * box. A tip wider than the box keeps its start, where the words begin. */
export function tipShift(tip: Sides, box: Sides): number {
  const over = tip.right - box.right;
  const room = tip.left - box.left;
  return over > 0 && room > 0 ? -Math.min(over, room) : 0;
}

/** The window, narrowed by every ancestor that clips or scrolls sideways. */
function visibleSides(node: Element): Sides {
  let left = 0;
  let right = document.documentElement.clientWidth;
  for (let up = node.parentElement; up; up = up.parentElement) {
    if (getComputedStyle(up).overflowX === 'visible') continue;
    const sides = up.getBoundingClientRect();
    left = Math.max(left, sides.left);
    right = Math.min(right, sides.right);
  }
  return { left: left + EDGE, right: right - EDGE };
}

/** Moves a shown tip back inside what the reader can see of it. */
export function keepTipInside(tip: HTMLElement): void {
  tip.style.translate = '';
  const shift = tipShift(tip.getBoundingClientRect(), visibleSides(tip));
  if (shift) tip.style.translate = `${shift}px`;
}
