/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import type { FilterableItem } from '../../data/filterable-item.js';
import {
  carriesMilestone,
  milestoneChoices,
  NO_MILESTONE,
} from './milestone-pick.js';

const issue = (
  repo: string,
  milestone: FilterableItem['milestone'],
  forge = 'github',
): FilterableItem => ({
  forge,
  repo,
  title: 't',
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
  milestone,
});
const ms = (
  number: number,
  title: string,
  openCount: number,
  closedCount: number,
  state: 'open' | 'closed' = 'open',
) => ({ number, title, state, openCount, closedCount });

describe('carriesMilestone', () => {
  test('lets everything through when nothing is picked', () => {
    expect(carriesMilestone(null, '')).toBe(true);
    expect(carriesMilestone(ms(1, 'v1', 1, 0), undefined)).toBe(true);
  });

  test('matches a milestone by its title, whatever the case', () => {
    expect(carriesMilestone(ms(1, 'V1.0', 1, 0), 't:v1.0')).toBe(true);
    expect(carriesMilestone(ms(1, 'v2', 1, 0), 't:v1.0')).toBe(false);
    expect(carriesMilestone(null, 't:v1.0')).toBe(false);
  });

  test('No milestone matches an issue in none, and only that', () => {
    expect(carriesMilestone(null, NO_MILESTONE)).toBe(true);
    expect(carriesMilestone(undefined, NO_MILESTONE)).toBe(true);
    expect(carriesMilestone(ms(1, 'v1', 1, 0), NO_MILESTONE)).toBe(false);
  });

  test('matches any of several picks', () => {
    const saved = `${NO_MILESTONE}\nt:v1`;
    expect(carriesMilestone(ms(1, 'v1', 1, 0), saved)).toBe(true);
    expect(carriesMilestone(null, saved)).toBe(true);
    expect(carriesMilestone(ms(2, 'v2', 1, 0), saved)).toBe(false);
  });

  test('a milestone titled none is not No milestone', () => {
    expect(carriesMilestone(ms(1, 'none', 1, 0), NO_MILESTONE)).toBe(false);
  });
});

describe('milestoneChoices', () => {
  test('offers nothing when no issue is in a milestone', () => {
    expect(milestoneChoices([issue('a/b', null)])).toEqual([]);
  });

  test('lists No milestone first with its count, then each open milestone', () => {
    const choices = milestoneChoices([
      issue('a/b', ms(1, 'v2', 2, 1)),
      issue('a/b', null),
      issue('a/b', null),
      issue('a/b', ms(2, 'v1', 3, 3)),
    ]);
    expect(choices.map((c) => [c.value, c.text, c.detail])).toEqual([
      [NO_MILESTONE, 'No milestone', '2'],
      ['t:v1', 'v1', undefined],
      ['t:v2', 'v2', undefined],
    ]);
    expect(choices[0].milestone).toBeUndefined();
    expect(choices.slice(1).map((c) => c.milestone)).toEqual([
      { openCount: 3, closedCount: 3, repos: 'a/b' },
      { openCount: 2, closedCount: 1, repos: 'a/b' },
    ]);
  });

  test('leaves out a closed milestone and counts a milestone once per issue', () => {
    const choices = milestoneChoices([
      issue('a/b', ms(1, 'v1', 2, 2)),
      issue('a/b', ms(1, 'v1', 2, 2)),
      issue('a/b', ms(2, 'old', 0, 4, 'closed')),
    ]);
    expect(choices.map((c) => [c.text, c.milestone])).toEqual([
      ['v1', { openCount: 2, closedCount: 2, repos: 'a/b' }],
    ]);
  });

  test('one name in several repositories is one option', () => {
    const choices = milestoneChoices([
      issue('a/b', ms(1, 'v1', 1, 1)),
      issue('a/c', ms(7, 'V1', 2, 0)),
      issue('a/c', ms(7, 'V1', 2, 0)),
    ]);
    expect(choices).toHaveLength(1);
    expect(choices[0].value).toBe('t:v1');
    expect(choices[0].milestone).toEqual({
      openCount: 3,
      closedCount: 1,
      repos: '2 repos',
    });
  });

  test('the same name in two repos of different forges is two repos', () => {
    const choices = milestoneChoices([
      issue('a/b', ms(1, 'v1', 1, 0), 'github'),
      issue('a/b', ms(1, 'v1', 1, 0), 'forgejo'),
    ]);
    expect(choices[0].milestone).toEqual({
      openCount: 2,
      closedCount: 0,
      repos: '2 repos',
    });
  });
});
