// What a tapped notification names a line of the card by. The server writes the
// same in the address: a runner and a mirror by their hideId, a deployment by
// its environment.

export type LineKind = 'runner' | 'mirror' | 'deployment';

export function lineRefOf(
  kind: LineKind,
  of: { forge: string; fullName: string },
  item: string | undefined,
): string {
  return `${kind}:${of.forge}:${of.fullName}:${item ?? ''}`;
}
