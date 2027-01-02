import type { Retyped } from '../data/api.js';
import { labelKey } from './label-name';

const HEX = /^[0-9a-f]{6}$/i;

// The colour a chip's dot may wear, as lower-case hex without the `#`, or undefined
// for the neutral chip. The rows and the Label filter both ask this, so a
// malformed colour looks the same in both.
export function labelChipColor(color: string | undefined): string | undefined {
  return color && HEX.test(color) ? color.toLowerCase() : undefined;
}

// The inline style of a coloured chip, or undefined for the neutral one: the
// forge's colour as the custom property the chip's 8px dot reads, and nothing
// else. The chip stays outlined in the app's own ink, so every label has the
// same contrast whatever colour the forge chose. The rows, the dialogs' header
// chips and the Label filter draw it, so one label looks the same everywhere.
export function labelChipStyle(color: string | undefined): string | undefined {
  const hex = labelChipColor(color);
  return hex ? `--label-dot: #${hex}` : undefined;
}

// The colour each label name wears in the Label filter, by labelKey. A pick is
// stored by name, so a chip has to look its colour up, and one name can carry
// different colours in different repos. The rule is that a name gets a colour
// only when every item in scope that colours it agrees; where they differ it
// gets none and the chip stays neutral, rather than claim a colour that is only
// some repos' label. The vote is over the items passed in, which the caller
// takes after the other filters, so a colour can change as those filters narrow
// the list. A copy with no usable colour takes no part in the vote.
export function labelChipColors(
  items: readonly {
    labels?: Retyped<'Label', { name: string; color?: string }>[];
  }[],
): Map<string, string> {
  const seen = new Map<string, string | null>();
  for (const item of items) {
    for (const { name, color } of item.labels ?? []) vote(seen, name, color);
  }
  const colors = new Map<string, string>();
  for (const [key, hex] of seen) if (hex) colors.set(key, hex);
  return colors;
}

// One copy's vote: its colour stands unless a different one was already seen,
// which turns the name neutral (null).
function vote(
  seen: Map<string, string | null>,
  name: string,
  color: string | undefined,
): void {
  const hex = labelChipColor(color);
  if (!hex) return;
  const key = labelKey(name);
  const known = seen.get(key);
  if (known === undefined) seen.set(key, hex);
  else if (known !== hex) seen.set(key, null);
}
