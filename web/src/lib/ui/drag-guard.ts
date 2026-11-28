// A drag that starts and ends on an element is a text-selection gesture, not a
// click (a link never opens on one either). Call the returned function from the
// element's click handler.
export function dragGuard(target: HTMLElement): (event: MouseEvent) => boolean {
  let down: { x: number; y: number } | null = null;
  target.addEventListener('pointerdown', (event) => {
    down = { x: event.clientX, y: event.clientY };
  });
  return (event) => {
    const start = down;
    down = null;
    // detail 0 is a keyboard click: no pointer path to judge.
    return (
      event.detail > 0 &&
      start !== null &&
      Math.hypot(event.clientX - start.x, event.clientY - start.y) > 5
    );
  };
}
