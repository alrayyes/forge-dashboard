import { describe, expect, test } from 'vitest';
import type { ForgeHealthEntry } from '../data/forge-lock.js';
import { el } from '../ui/dom.js';
import { createRowClaims } from './row-claims.js';

const down = { forge: 'f', reachable: false } as ForgeHealthEntry;
const up = { forge: 'f', reachable: true } as ForgeHealthEntry;

function claims(forges: ForgeHealthEntry[]) {
  return createRowClaims({ forges: () => forges, ago: (t) => `ago(${t})` });
}

describe('createRowClaims', () => {
  test('a reachable forge leaves a pill as it is', () => {
    const pill = el('span', 'pill', 'ok');
    pill.title = 'tip';
    expect(claims([up]).claimed(pill, { forge: 'f' })).toBe(pill);
    expect(pill.title).toBe('tip');
    expect(pill.dataset.claim).toBeUndefined();
  });

  test('an unreachable forge marks a pill as an earlier answer', () => {
    const pill = el('span', 'pill', 'ok');
    pill.title = 'tip';
    const c = claims([down]);
    c.claimed(pill, { forge: 'f' });
    const earlier = c.stateClaim({ forge: 'f' }).earlier;
    expect(pill.dataset.claim).toBe('carried_over');
    expect(pill.title).toBe(`tip. ${earlier}`);
    expect(pill.querySelector('.sr-only')?.textContent).toBe(` ${earlier}`);
  });

  test('a pill with its own name gets the words in that name', () => {
    const pill = el('span', 'pill', 'ok');
    pill.setAttribute('aria-label', 'Checks passed');
    const c = claims([down]);
    c.claimed(pill, { forge: 'f' });
    const earlier = c.stateClaim({ forge: 'f' }).earlier;
    expect(pill.getAttribute('aria-label')).toBe(`Checks passed ${earlier}`);
    expect(pill.querySelector('.sr-only')).toBeNull();
    expect(pill.title).toBe(earlier);
  });

  test('actions are closed while the forge is down', () => {
    expect(claims([down]).stateClaim({ forge: 'f' }).actionsOpen).toBe(false);
    expect(claims([up]).stateClaim({ forge: 'f' }).actionsOpen).toBe(true);
  });
});
