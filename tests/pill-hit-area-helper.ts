import type { Locator } from '@playwright/test';

// A filter pill is drawn 32px high and gets its 44px phone target from a
// ::after that reaches 6px past each edge (#1753), which boundingBox ignores.
// This asks the page who owns a point 5px and 7.5px above and below the pill:
// the pill itself for the first pair, a neighbour for the second (a point at
// exactly 6px snaps to the neighbour).
export async function hitAreaAround(pill: Locator): Promise<boolean[]> {
  await pill.evaluate((p) => p.scrollIntoView({ block: 'center' }));
  return pill.evaluate((p) => {
    const r = p.getBoundingClientRect();
    const x = r.left + r.width / 2;
    const owns = (y: number) => {
      const e = document.elementFromPoint(x, y);
      return e === p || p.contains(e);
    };
    return [
      owns(r.top - 5),
      owns(r.bottom + 5),
      owns(r.top - 7.5),
      owns(r.bottom + 7.5),
    ];
  });
}

export const PILL_HIT_AREA = [true, true, false, false];
