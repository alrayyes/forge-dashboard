import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import type { FilterableItem } from '../../data/filterable-item.js';
import { resetForgeCapabilities } from '../../data/forges.js';
import { activeFilterChips } from './active-filters.js';
import { causesFromChips, emptyView } from './empty-results.js';
import { matchesFilters, optionPool } from './matching.js';
import { setNeedsKnowledge } from './needs.js';
import { forgeScope } from './offers.js';

// The "Needs you" filter (#8877).

const item = (number: number) =>
  ({ forge: 'forgejo', repo: 'sandbox/dotfiles', number }) as FilterableItem;
const rows = [item(61), item(62)];
const marked = (row: { number?: number }) => row.number === 61;
const numbers = (list: FilterableItem[]) => list.map((row) => row.number);

beforeEach(resetForgeCapabilities);
afterEach(() => setNeedsKnowledge(undefined));

const shown = (needs?: string) =>
  numbers(
    rows.filter((row) =>
      matchesFilters(row, true, needs ? { needs } : {}, undefined),
    ),
  );

describe('which rows the pick keeps', () => {
  test('only the marked ones', () => {
    setNeedsKnowledge({ marked, unread: '' });

    expect(shown('you')).toEqual([61]);
    expect(shown()).toEqual([61, 62]);
  });

  test('every row until it is known which are marked', () => {
    expect(shown('you')).toEqual([61, 62]);
  });

  test('its own choices are counted without it', () => {
    setNeedsKnowledge({ marked, unread: '' });

    expect(numbers(optionPool(rows, true, { needs: 'you' }, 'needs'))).toEqual([
      61, 62,
    ]);
  });

  test('the Forge pills are judged with it applied', () => {
    setNeedsKnowledge({ marked, unread: '' });

    expect(numbers(forgeScope(rows, true, { needs: 'you' }))).toEqual([61]);
  });
});

describe('the chip and the emptied list', () => {
  const view = (shared: Record<string, string>) => {
    const chips = activeFilterChips({
      state: { shared, pr: {}, issue: {}, view: {} },
      pullsView: true,
      drafts: false,
      repoChoices: [],
      authorChoices: [],
      selectText: (col, value) => `${col}:${value}`,
      clear: {
        pill: () => {},
        picks: () => {},
        select: () => {},
        segment: () => {},
        drafts: () => {},
      },
    });
    return emptyView(
      'pull requests',
      causesFromChips(chips, () => null),
    );
  };
  const unread = 'Couldn’t check for mentions.';

  test('says nothing needs you once that is known', () => {
    setNeedsKnowledge({ marked, unread: '' });

    expect(view({ needs: 'you' }).text).toBe('Nothing needs you.');
    expect(view({ needs: 'you' }).resets.map((r) => r.reset)).toEqual([
      'Clear Needs you',
    ]);
  });

  test('does not say it before the notifications have loaded', () => {
    expect(view({ needs: 'you' }).text).toBe(
      'No pull requests match these filters: Needs you.',
    );
  });

  test('says they could not be read, whatever else is picked', () => {
    setNeedsKnowledge({ marked, unread });

    expect(view({ needs: 'you' }).text).toBe(unread);
    expect(view({ needs: 'you', title: 'x' }).text).toBe(unread);
  });
});
