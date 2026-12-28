// What a row's rail is painted, against what a token is painted, for the
// component tests of the two lists that draw one (#6930).

/** The computed colour a token such as `--good` paints. */
export function tokenColour(token: string): string {
  const probe = document.createElement('i');
  probe.style.color = `var(${token})`;
  document.body.append(probe);
  const colour = getComputedStyle(probe).color;
  probe.remove();
  return colour;
}

/** The colour of the rail a row draws at its left edge. */
export function railColour(row: Element): string {
  const rail = row.querySelector(':scope > .state-rail') as HTMLElement;
  return getComputedStyle(rail).borderLeftColor;
}
