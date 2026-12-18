import { describe, expect, test } from 'bun:test';
import { addedLabels, cueFor } from './change-cue';

describe('cueFor', () => {
  test('nothing changed, nothing marked', () => {
    expect(cueFor([])).toEqual({ row: false, pills: [] });
  });

  test('a changed label marks the row and rings the label chips', () => {
    expect(cueFor(['labels'])).toEqual({ row: true, pills: ['labels'] });
  });

  test('the milestone counts mark the row and ring the milestone chip', () => {
    expect(cueFor(['milestone'])).toEqual({ row: true, pills: ['milestone'] });
  });

  test('Behind marks the row and rings the Behind chip', () => {
    expect(cueFor(['behind'])).toEqual({ row: true, pills: ['behind'] });
  });

  test('a title or merge state marks the row alone: no pill changed', () => {
    expect(cueFor(['title'])).toEqual({ row: true, pills: [] });
    expect(cueFor(['mergeStatus'])).toEqual({ row: true, pills: [] });
  });

  test('a CI-only change rings the CI pill and leaves the row alone', () => {
    expect(cueFor(['ci', 'checks'])).toEqual({ row: false, pills: ['ci'] });
  });

  test('what CI drags along with it still counts as CI only', () => {
    expect(
      cueFor(['ci', 'checks', 'readyToMerge', 'failingCi', 'status']),
    ).toEqual({ row: false, pills: ['ci'] });
    expect(cueFor(['allowedActions', 'ci'])).toEqual({
      row: false,
      pills: ['ci'],
    });
  });

  test('a real CI flip, with the merge state and counts that move with it', () => {
    // A failing run turning green on the same head: the forge's merge status
    // follows its checks, and so do the counts and what the row may do.
    expect(
      cueFor([
        'ci',
        'checks',
        'pendingChecks',
        'mergeStatus',
        'status',
        'readyToMerge',
        'failingCi',
        'allowedActions',
        'autoMergeHeldBy',
      ]),
    ).toEqual({ row: false, pills: ['ci'] });
  });

  test('CI with another change marks the row too, and both pills ring', () => {
    expect(cueFor(['ci', 'labels'])).toEqual({
      row: true,
      pills: ['ci', 'labels'],
    });
  });

  test('a field CI also moves, on its own, is not a CI change', () => {
    expect(cueFor(['status'])).toEqual({ row: true, pills: [] });
  });
});

describe('addedLabels', () => {
  const label = (name: string) => ({ name, color: 'fff' });

  test('names the labels the row did not have', () => {
    expect(addedLabels([label('bug')], [label('bug'), label('p1')])).toEqual([
      'p1',
    ]);
  });

  test('a removed label adds none', () => {
    expect(addedLabels([label('bug'), label('p1')], [label('bug')])).toEqual(
      [],
    );
  });

  test('copes with a side that has no labels', () => {
    expect(addedLabels(undefined, [label('bug')])).toEqual(['bug']);
    expect(addedLabels([label('bug')], undefined)).toEqual([]);
  });
});
