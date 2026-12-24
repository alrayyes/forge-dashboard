import { expect, test } from 'bun:test';
import { markSegments, numberMarks, textMarks } from './search-marks.js';

test('every occurrence is marked, whatever its case', () => {
  expect(textMarks('Merge the merge queue', 'merge')).toEqual([
    [0, 5],
    [10, 15],
  ]);
  expect(textMarks('Merge the merge queue', 'MERGE')).toHaveLength(2);
});

test('occurrences do not overlap', () => {
  expect(textMarks('aaaa', 'aa')).toEqual([
    [0, 2],
    [2, 4],
  ]);
});

test('an empty term or no match marks nothing', () => {
  expect(textMarks('Merge', '')).toEqual([]);
  expect(textMarks('Merge', 'spring')).toEqual([]);
});

test('a letter that lower-cases longer does not shift later marks', () => {
  const title = 'İİ merge';
  const [range] = textMarks(title, 'merge');
  expect(title.slice(...range)).toBe('merge');
});

test('a number is marked from its start only, with or without the #', () => {
  expect(numberMarks(412, '41')).toEqual([[0, 2]]);
  expect(numberMarks(412, '#41')).toEqual([[0, 2]]);
  expect(numberMarks(412, ' #412 ')).toEqual([[0, 3]]);
  expect(numberMarks(1410, '41')).toEqual([]);
  expect(numberMarks(412, 'fix 41')).toEqual([]);
  expect(numberMarks(412, '##41')).toEqual([]);
});

test('text splits into marked and unmarked runs', () => {
  expect(markSegments('a merge b', [[2, 7]])).toEqual([
    { text: 'a ', marked: false },
    { text: 'merge', marked: true },
    { text: ' b', marked: false },
  ]);
  expect(markSegments('merge', [[0, 5]])).toEqual([
    { text: 'merge', marked: true },
  ]);
  expect(markSegments('merge', [])).toEqual([{ text: 'merge', marked: false }]);
});
